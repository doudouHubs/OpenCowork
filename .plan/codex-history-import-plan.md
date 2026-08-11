# Codex 历史会话手动导入计划

## 1. 摘要与范围

为 OpenCowork 增加一个设置页上的“手动同步 Codex 历史”入口。点击后，主进程扫描本机 Codex CLI 的历史会话目录，解析可显示的 user/assistant transcript，并将其写入 OpenCowork 现有 SQLite 会话与消息表。

本次覆盖：

- 自动定位当前用户目录下的 `~/.codex/sessions/**/*.jsonl`。
- 读取 `session_index.jsonl` 作为会话标题索引；不把 `history.jsonl` 当作完整 transcript。
- 解析 `session_meta`、`turn_context`、可见 `response_item` / `event_msg` 消息。
- 导入会话标题、创建/更新时间、工作目录、模型信息和可见文本内容。
- 支持重复点击同步：已导入会话按稳定 ID 找到，并用最新解析出的 transcript 替换原消息，不创建重复会话或重复消息。
- 复用现有 MessagePack IPC、会话 DAO、消息 DAO 和 `chat:session-updated` UI 刷新链路。

本次不覆盖：

- Codex 文件运行时监听、后台追踪、增量 watcher 或双向同步。
- `auth.json`、token、OAuth 凭据或其他认证文件。
- `history.jsonl` 中只有输入索引的记录作为独立消息导入。
- `reasoning`、`encrypted_content`、tool call/tool result、MCP、子代理活动等运行事件的原样展示。
- `archived_sessions` 的额外兼容，除非实现阶段确认其格式与当前 `sessions` 完全一致。
- 数据库 schema 新增字段或 native worker C# 代码改造。

## 2. 需求与验收标准

### 功能需求

1. 设置页“数据管理”区域提供独立的 Codex 历史同步按钮。
2. 点击按钮后，OpenCowork 从 `path.join(os.homedir(), '.codex', 'sessions')` 读取会话文件；renderer 不直接读取 Codex 文件。
3. 每个有效 Codex 会话最多对应一个 OpenCowork 会话：
   - OpenCowork 会话 ID 使用 `codex-<Codex session id>`。
   - 不使用标题、首条文本或文件名作为唯一键。
4. 首次同步创建会话；再次同步更新同一会话的元数据并完整替换消息。
5. 可见文本映射为 OpenCowork 的 `system`、`user`、`assistant` 消息；空消息、不可显示事件和未知事件安全跳过。
6. 会话能够出现在现有侧栏，并能打开查看导入内容。
7. 同步结果向用户显示新增会话数、更新会话数、消息数、跳过/失败数量；目录不存在或权限不足时显示可读错误。
8. Codex 文件损坏、单行 JSON 无法解析或单个会话无有效消息时，不应导致主进程崩溃或阻止其他文件继续导入。

### 验收标准

- 点击一次后，当前 `~/.codex/sessions` 中的有效历史会话可在 OpenCowork 会话列表中看到。
- 已有标题优先使用 `session_index.jsonl` 的 `thread_name`；无索引时使用首条用户文本或稳定 fallback 标题。
- 会话的 `workingFolder` 来自 Codex 的 `session_meta.payload.cwd` 或 `turn_context.payload.cwd`，模型信息来自 `turn_context.payload.model`（有值时）。
- 同一会话连续点击同步两次，OpenCowork 会话数量不增加，消息数量不累加，内容保持一致。
- Codex 文件追加新事件后再次点击同步，已有 OpenCowork 会话能够显示最新消息。
- OpenCowork 已打开某个导入会话时再次同步，现有 `chat:session-updated` 事件可以触发摘要更新和消息重载，不需要重启应用。
- 不会读取或输出 `auth.json`、token、secret 等凭据内容。
- `npm run typecheck` 与 `npm run lint` 通过；手动 smoke test 覆盖首次导入、重复导入、追加消息和异常文件。

## 3. 架构设计与关键类型

### 3.1 读取边界

主进程使用 Node `fs/promises`、`path` 和 `os`：

- 允许读取：
  - `~/.codex/session_index.jsonl`
  - `~/.codex/sessions/**/*.jsonl`
- 不接受 renderer 传入任意路径，首版固定使用 `os.homedir()` 下的 Codex 目录。
- 递归扫描时只处理 `.jsonl` 普通文件，不跟随未知 symlink。
- 会话文件按行读取，避免一次性把超大 rollout 文件全部展开；文件尾部不完整 JSON 行可记录为可忽略错误。

### 3.2 Codex 解析模型

在 `src/main/migration/codex-history-parser.ts` 内定义内部类型和纯解析函数：

```ts
interface CodexHistorySession {
  sourceId: string
  sourceFile: string
  title: string
  createdAt: number
  updatedAt: number
  workingFolder?: string
  modelId?: string
  messages: Array<{
    id: string
    role: 'system' | 'user' | 'assistant'
    content: string | Array<Record<string, unknown>>
    createdAt: number
    sortOrder: number
    meta?: Record<string, unknown>
  }>
}

interface CodexHistoryImportResult {
  success: boolean
  sourceRoot: string
  discoveredSessions: number
  importedSessions: number
  updatedSessions: number
  importedMessages: number
  skippedSessions: number
  skippedFiles: number
  errors: string[]
  error?: string
}
```

解析规则：

- 首先读取首个有效 `session_meta`，以 `payload.id` 为权威 `sourceId`；缺少稳定 ID 的文件跳过。
- 从 `session_meta.payload.cwd`、`turn_context.payload.cwd` 读取工作目录。
- 从 `turn_context.payload.model` 读取模型；会话写入 `providerId: 'codex-oauth'`，只有模型有效时才设置 `modelId` 和 `modelSelectionMode: 'manual'`，否则使用 `inherit`。
- 会话模式固定为 `code`，因为来源是 Codex CLI；导入的 system prompt/tool snapshot 不复原，继续运行时使用 OpenCowork 当前运行时配置。
- 标题优先从 `session_index.jsonl` 的 `id -> thread_name` 映射读取，并加 `Codex: ` 来源前缀；没有索引时从首条 user 文本生成短标题，仍没有文本时使用 `Codex session <short id>`。
- 创建时间优先使用 `session_meta.payload.timestamp`，更新时间使用最后一个有效事件的 `timestamp`；全部转换为毫秒时间戳。
- 可见消息来源按以下优先级解析：
  - `response_item.payload.type === 'message'`：读取 `payload.role` 和 `payload.content`。
  - `response_item.payload.type === 'agent_message'`：映射为 assistant。
  - `event_msg.payload.type === 'user_message'`：作为 user 消息候选，仅在没有同内容/相近时间的 `response_item` user 消息时补入，避免重复。
- 内容项只保留 `input_text`、`output_text` 和可安全映射的图片项；多个文本块保留为 content block 数组，单一文本可保存为字符串。
- `reasoning`、`encrypted_content`、function/tool/MCP/web-search 事件和其他运行元数据不转成聊天消息。
- 消息顺序以 JSONL 文件事件顺序为准，使用连续 `sortOrder`；不要按时间戳重新排序破坏 transcript 顺序。
- 稳定消息 ID 优先使用 Codex payload 内稳定 ID，否则使用 `codex-<sourceId>-line-<行号>`；所有 ID 加 `codex-` 前缀，避免与 OpenCowork 普通 nanoid 冲突。
- `meta` 可写入轻量来源信息，例如 `externalSource: 'codex'`、原始 sourceId、事件类型和行号，供排查使用；不写入 reasoning 或加密载荷。

### 3.3 导入编排

在 `src/main/migration/codex-history-import.ts` 中实现：

1. 加载标题索引并扫描会话文件。
2. 解析每个文件，过滤无有效可见消息的会话。
3. 调用 `projectsDao.ensureDefaultProject()`，将导入会话挂到默认非插件项目；会话自身的 Codex `workingFolder` 优先保留。
4. 通过 `sessionsDao.getSession(codex-<sourceId>)` 判断新旧会话。
5. 新会话调用 `sessionsDao.createSession(...)`；已有会话调用 `sessionsDao.updateSession(...)` 更新标题、时间、项目、工作目录、provider/model 元数据。
6. 调用 `messagesDao.replaceMessages(sessionId, messages)` 完整替换 transcript。该操作本身使用 native worker 事务，不追加重复消息。
7. 每个会话成功完成后发出一次 `chat:session-updated`，原因复用 `messages-replaced`，让现有 `App.tsx` 刷新摘要并在有 resident messages 时重新加载。
8. 单个文件失败只进入结果 `errors`，继续处理其他会话；错误数量限制为有限条目，避免把整份日志返回 renderer。

首版不新增数据库字段，也不复用现有 `external_chat_id`，因为该字段属于消息插件会话语义。稳定 ID 已足够支持手动同步幂等。

### 3.4 IPC 设计

新增 MessagePack invoke 通道：

```ts
codex-history:import:msgpack
```

请求 payload 使用 `{}`，返回 `CodexHistoryImportResult`。

不新增 preload API：项目现有 preload 已安全暴露 `electron.ipcRenderer`，renderer 通过现有 `ipcClient` 和 MessagePack 路由调用。需要把基础通道加入：

- `src/shared/messagepack/binary-ipc.ts` 的 channel 常量。
- `src/renderer/src/lib/ipc/channels.ts` 的 `IPC.CODEX_HISTORY_IMPORT`。
- `src/renderer/src/lib/ipc/messagepack-channel-routing.ts` 的 MessagePack invoke 白名单。

新增 `src/main/ipc/codex-history-handlers.ts`：

- 导出 `registerCodexHistoryHandlers()`。
- 使用 `registerMessagePackHandler` 注册通道。
- handler 开始时等待 `initializeDatabase()`，再调用导入编排。
- 在 `src/main/index.ts` 的 DB handler 注册附近注册该 handler。

为复用现有事件协议，将 `src/main/ipc/db-handlers.ts` 的 `emitSessionUpdated` 提取为可复用导出函数，或抽到独立的 session event helper；不新增另一套 renderer 刷新事件。

## 4. 分步实施

### Step 1：建立解析器

文件：

- 新增 `src/main/migration/codex-history-parser.ts`
- 新增 `src/main/migration/codex-history-import.ts`

工作内容：

- 实现 Codex 根目录、索引文件和 sessions 文件扫描。
- 实现安全的 JSONL 行解析、事件过滤、文本/图片内容提取、时间归一化和标题 fallback。
- 实现稳定 session/message ID。
- 为 malformed line、缺失 `session_meta`、无有效消息、未知角色设置明确的 skip 结果。
- 保持 parser 不依赖 Electron、React 或 renderer 类型；导入结果只返回结构化数据。

### Step 2：接入主进程 IPC

文件：

- 新增 `src/main/ipc/codex-history-handlers.ts`
- 修改 `src/main/index.ts`
- 修改 `src/main/ipc/db-handlers.ts` 或新增 session event helper
- 修改 `src/shared/messagepack/binary-ipc.ts`

工作内容：

- 注册 MessagePack 导入通道。
- 将 parser 结果编排到现有 `projectsDao`、`sessionsDao`、`messagesDao`。
- 新会话 create，旧会话 update + `replaceMessages`。
- 导入完成后逐会话发送 `messages-replaced` 事件。
- 统一错误边界，不向 renderer 传播文件内容或敏感字段。

### Step 3：接入 renderer 调用

文件：

- 修改 `src/renderer/src/lib/ipc/channels.ts`
- 修改 `src/renderer/src/lib/ipc/messagepack-channel-routing.ts`
- 修改 `src/renderer/src/components/settings/SettingsPage.tsx`

工作内容：

- 在 SettingsPage Data Management 区增加独立 Codex 卡片/按钮，不复用普通 JSON backup import 的文件选择器。
- 增加 `isImportingCodexHistory` 状态，执行期间禁用按钮并显示现有 Loader 图标。
- 调用 `ipcClient.invoke(IPC.CODEX_HISTORY_IMPORT, {})`。
- 根据返回结果显示新增/更新/消息数和跳过/错误提示。
- 现有 `App.tsx` 的 `chat:session-updated` 监听逻辑应复用，不新增 renderer store 导入逻辑；如实际 smoke test 发现新会话未出现，再最小调整现有 `upsertSessionFromSync` 刷新边界。

### Step 4：补充国际化

文件：

- `src/renderer/src/locales/en/settings.json`
- `src/renderer/src/locales/zh/settings.json`
- 其余 `src/renderer/src/locales/*/settings.json`（按项目 locale key 同步要求补齐）

新增 key 至少包括：

- Codex 历史卡片标题。
- 说明“读取本机 `~/.codex/sessions`，不会实时追踪”。
- 同步按钮文案。
- 同步进行中文案。
- 成功摘要：新增会话、更新会话、消息数。
- 无会话、目录不存在、部分文件跳过、同步失败文案。

英文和中文提供正式本地化文本；其他语言按现有项目策略补英文 fallback，避免 key 缺失。

### Step 5：验证与收尾

- 检查首次同步、第二次同步、Codex transcript 追加后的第三次同步。
- 检查包含 `reasoning`、tool call、encrypted content 和 malformed line 的文件不会污染聊天消息或导致崩溃。
- 检查带 `cwd`、带 model、缺少 index title 的会话元数据。
- 检查没有 `~/.codex/sessions` 时 UI 显示明确错误。
- 执行 `npm run typecheck`。
- 执行 `npm run lint`。
- 运行 `npm run dev` 做设置页和会话侧栏 smoke test。

## 5. 测试策略与风险

### 静态与单元边界

仓库当前没有现成测试套件，因此 parser 应保持纯函数边界，便于后续补测试；本次最低验证为 typecheck、lint 和手动 smoke test。若实现阶段发现已有可用测试 runner，再为 parser 增加最小 fixture 覆盖：正常消息、重复 user event、缺失 session_meta、损坏 JSONL、reasoning/tool 跳过和稳定 ID。

### 主要风险

1. **Codex 私有 JSONL 格式变化**
   - 缓解：只依赖已观察到的顶层 `timestamp/type/payload`、`session_meta`、`turn_context`、message/user_message 结构；未知事件跳过，不让解析失败中断全量导入。

2. **同一用户消息在多个事件中重复出现**
   - 缓解：以 `response_item` message 为主，`event_msg.user_message` 只作为缺失补充，并按文本、角色、相近时间/turn 信息去重。

3. **重复同步造成消息重复或旧消息残留**
   - 缓解：session ID 和 message ID 稳定；同步使用 `replaceMessages` 而不是 `addMessages`，并用既有会话更新事件刷新 UI。

4. **导入内容无法完整恢复 Codex 运行态**
   - 缓解：明确只导入可见 user/assistant transcript；reasoning、工具调用、加密内容不伪装为普通消息。继续发送时使用 OpenCowork 当前 prompt/tool/runtime，而不是声称可无缝恢复 Codex 运行上下文。

5. **大文件或并发写入**
   - 缓解：主进程逐行读取；尾部不完整行忽略并报告；本功能是用户主动触发，不建立 watcher，也不承诺导入正在写入的最后一条事件。

6. **会话刷新竞态**
   - 缓解：复用 `chat:session-updated` 的 `messages-replaced` reason；现有 `App.tsx` 已对该 reason 做 resident message reload。若导入期间用户正在流式运行同一 session，应在 UI 或 handler 中避免覆盖正在运行的 OpenCowork 会话，至少在实现阶段验证并明确行为。

7. **跨平台 Codex 目录差异**
   - 缓解：使用 `os.homedir()` 和 `path.join()`，不硬编码 Windows 用户路径；目录不存在时返回可读结果。