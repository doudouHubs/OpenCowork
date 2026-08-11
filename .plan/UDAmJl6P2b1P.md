# Codex 历史会话手动导入计划

## 1. 摘要与范围

为 OpenCowork 增加设置页上的“手动同步 Codex 历史会话”入口。用户点击后，由主进程扫描本机 Codex CLI 的历史会话目录，解析可显示的 user/assistant transcript，并写入 OpenCowork 现有 SQLite 会话与消息表。

本次覆盖：

- 扫描 `path.join(os.homedir(), '.codex', 'sessions/**/*.jsonl')`。
- 读取 `session_index.jsonl` 作为标题索引。
- 解析 `session_meta`、`turn_context`、可见 `response_item` / `event_msg` 消息。
- 导入会话标题、创建/更新时间、工作目录、模型和可见文本。
- 支持重复点击同步：按稳定 Codex 会话 ID更新已有会话并完整替换消息，不重复创建。
- 复用现有 MessagePack IPC、会话/消息 DAO 和 `chat:session-updated` UI 刷新链路。

本次不覆盖：

- 文件运行时监听、后台追踪、增量 watcher 或双向同步。
- `auth.json`、token、OAuth 凭据及其他认证文件。
- 将 `history.jsonl` 的输入索引当作完整 transcript。
- 将 reasoning、encrypted content、tool/MCP/web-search/sub-agent 事件伪装为聊天消息。
- Codex 运行态、原始 system prompt、tool snapshot 的无损恢复。
- 数据库 schema 新增字段或 native worker C# 改造。

## 2. 需求与验收标准

### 需求

1. 设置页“数据管理”区域提供独立 Codex 历史同步按钮。
2. renderer 不直接读取 Codex 文件，主进程固定读取当前用户目录下的 Codex sessions。
3. 每个 Codex 会话最多对应一个 OpenCowork 会话，ID 使用 `codex-<sourceId>`；不使用标题、首条文本或文件名作为唯一键。
4. 首次同步创建会话；再次同步更新元数据并完整替换 transcript。
5. 有效的 system/user/assistant 文本可在 OpenCowork 中查看；空消息、未知事件和无有效消息的文件安全跳过。
6. 同步结果显示新增会话数、更新会话数、消息数、跳过/失败数量。
7. 目录不存在、权限不足、单行 JSON 损坏不能导致主进程崩溃或阻止其他文件导入。
8. 不读取或输出 `auth.json`、token、secret 等凭据内容。

### 验收标准

- 首次点击后，当前 `~/.codex/sessions` 中有效会话出现在 OpenCowork 侧栏。
- 标题优先使用 `session_index.jsonl` 的 `thread_name`；缺失时使用首条用户文本或稳定 fallback。
- `workingFolder` 来自 `session_meta.payload.cwd` 或 `turn_context.payload.cwd`；模型来自 `turn_context.payload.model`。
- 连续同步两次不会增加会话数或重复消息。
- Codex 文件追加新事件后再次同步，已有 OpenCowork 会话显示最新 transcript。
- 已打开导入会话时再次同步，现有 `chat:session-updated` 机制刷新摘要和消息。
- `npm run typecheck` 与 `npm run lint` 通过；手动 smoke test 覆盖首次、重复、追加和异常文件场景。

## 3. 架构设计与关键类型

### 3.1 解析器

新增 `src/main/migration/codex-history-parser.ts`，保持为不依赖 Electron/React 的纯解析边界。建议定义：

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

- 逐行读取 JSONL；只处理 `.jsonl` 普通文件，不跟随未知 symlink。
- 以首个有效 `session_meta.payload.id` 为权威 `sourceId`，缺少稳定 ID 的文件跳过。
- 读取 `session_meta.payload.cwd` / `turn_context.payload.cwd`、`turn_context.payload.model`、事件时间戳。
- 解析 `response_item.payload.type === 'message'` 和 `agent_message`；`event_msg.payload.type === 'user_message'` 只作为缺失补充，并按文本/角色/相近时间去重。
- 只保留 `input_text`、`output_text` 和可安全映射的图片内容；单一文本保存为字符串，多块内容保存为 content blocks。
- 跳过 reasoning、encrypted content、function/tool/MCP/web-search/sub-agent 等事件。
- 按 JSONL 事件顺序生成连续 `sortOrder`，不按时间戳重排 transcript。
- 消息 ID 优先使用 payload 内稳定 ID，否则使用 `codex-<sourceId>-line-<lineNumber>`；会话 ID 为 `codex-<sourceId>`。
- `meta` 只写入轻量来源信息，例如 `externalSource: 'codex'`、sourceId、事件类型和行号，不写入 reasoning 或加密载荷。
- 标题优先使用 `session_index.jsonl` 的 `id -> thread_name`，无标题时从首条 user 文本截短生成，最终 fallback 为 `Codex session <short id>`。
- 会话模式固定为 `code`；provider 使用 `codex-oauth`，仅在模型有效时设置 `modelId` 与 `modelSelectionMode: 'manual'`，否则使用 `inherit`。

### 3.2 导入编排

新增 `src/main/migration/codex-history-import.ts`：

1. 加载 `session_index.jsonl` 标题映射。
2. 扫描并解析 `sessions/**/*.jsonl`。
3. 过滤无 `session_meta`、无稳定 ID 或无有效可见消息的会话。
4. 调用 `projectsDao.ensureDefaultProject()`，将导入会话挂到默认非插件项目；Codex 工作目录优先保留。
5. 用 `sessionsDao.getSession('codex-' + sourceId)` 判断新旧。
6. 新会话调用 `sessionsDao.createSession`；旧会话调用 `sessionsDao.updateSession` 更新标题、时间、项目、工作目录和 provider/model 元数据。
7. 调用 `messagesDao.replaceMessages(sessionId, messages)` 完整替换 transcript；不使用 `addMessages` 追加，避免重复和旧消息残留。
8. 每个成功会话发出一次 `chat:session-updated`，reason 复用 `messages-replaced`，让既有 `App.tsx` 逻辑刷新 resident messages。
9. 单文件失败记录到结果 `errors` 后继续；错误返回数量应有限制，避免向 renderer 返回过大日志。

不新增数据库字段，也不复用 `external_chat_id`，因为该字段属于消息插件语义；稳定 ID 已满足手动同步幂等要求。

### 3.3 IPC

新增 MessagePack invoke 通道：

```ts
codex-history:import:msgpack
```

请求为 `{}`，返回 `CodexHistoryImportResult`。

新增 `src/main/ipc/codex-history-handlers.ts`：

- 导出 `registerCodexHistoryHandlers()`。
- 使用现有 `registerMessagePackHandler` 注册通道。
- 等待数据库初始化后调用导入编排。
- 在 `src/main/index.ts` 的 DB handler 注册附近注册。

修改：

- `src/shared/messagepack/binary-ipc.ts`：增加 channel 常量。
- `src/renderer/src/lib/ipc/channels.ts`：增加 `IPC.CODEX_HISTORY_IMPORT`。
- `src/renderer/src/lib/ipc/messagepack-channel-routing.ts`：加入 MessagePack invoke 白名单。
- `src/main/ipc/db-handlers.ts`：将 `emitSessionUpdated` 提取为可复用导出或抽成独立 session event helper；不新增另一套刷新事件。

不新增 preload API，renderer 复用现有 `window.electron.ipcRenderer` 和 `ipcClient`。

## 4. 分步实施与文件路径

### Step 1：实现 Codex parser

新增：

- `src/main/migration/codex-history-parser.ts`
- `src/main/migration/codex-history-import.ts`

实现目录定位、标题索引读取、JSONL 逐行解析、事件过滤、消息内容转换、时间归一化、稳定 ID、错误隔离和导入结果统计。

### Step 2：接入主进程

新增/修改：

- `src/main/ipc/codex-history-handlers.ts`
- `src/main/index.ts`
- `src/main/ipc/db-handlers.ts` 或新的 session event helper
- `src/shared/messagepack/binary-ipc.ts`

接入现有 DAO：

- `projectsDao.ensureDefaultProject()`
- `sessionsDao.getSession/createSession/updateSession`
- `messagesDao.replaceMessages`

保证新会话、更新会话和消息替换在每个会话粒度上可重复执行，并发送 `messages-replaced` 事件。

### Step 3：接入 renderer 设置页

修改：

- `src/renderer/src/lib/ipc/channels.ts`
- `src/renderer/src/lib/ipc/messagepack-channel-routing.ts`
- `src/renderer/src/components/settings/SettingsPage.tsx`

在 Data Management 区新增 Codex 卡片和按钮：

- 使用 `isImportingCodexHistory` 禁用重复点击并显示 Loader。
- 调用 `ipcClient.invoke(IPC.CODEX_HISTORY_IMPORT, {})`。
- 根据结构化结果显示新增/更新/消息数、跳过数和错误提示。
- 不复用普通 JSON backup 的文件选择器。
- 复用现有 `App.tsx` 的 `chat:session-updated` 监听；只有 smoke test 证明新会话未出现在侧栏时，才最小调整 `upsertSessionFromSync` 边界。

### Step 4：补充国际化

修改：

- `src/renderer/src/locales/en/settings.json`
- `src/renderer/src/locales/zh/settings.json`
- 其他 `src/renderer/src/locales/*/settings.json`，按项目现有策略补英文 fallback。

增加标题、说明、同步中、成功摘要、无历史目录、部分跳过和失败等 key。说明明确“手动同步、不实时追踪、读取本机 Codex sessions”。

### Step 5：验证

- 使用本机真实 Codex sessions 做首次导入。
- 再次导入确认不增加会话和消息。
- 对某会话追加可见事件后再次导入确认 transcript 更新。
- 检查 reasoning/tool/encrypted 事件不会进入聊天消息。
- 检查 malformed JSONL、缺少 `session_meta`、无 sessions 目录、无标题索引等情况。
- 执行 `npm run typecheck`、`npm run lint`。
- 执行 `npm run dev` 做设置页、侧栏、会话打开和重复同步 smoke test。

## 5. 测试策略与风险

### 测试策略

仓库当前没有固定测试套件，最低验证为 typecheck、lint 和手动 smoke test。parser 应保持纯函数边界；若实现阶段发现可用测试 runner，再补 fixture 覆盖正常消息、重复 user event、缺失 metadata、损坏 JSONL、reasoning/tool 跳过和稳定 ID。

### 风险与缓解

- Codex 私有格式变化：只依赖已确认字段，未知事件跳过，单行失败不阻塞全量导入。
- user 消息在 `response_item` 与 `event_msg` 重复：以 response message 为主，user_message 仅补缺并去重。
- 重复同步脏数据：稳定会话/消息 ID + `replaceMessages` 完整替换。
- 无法恢复 Codex 运行态：产品文案明确只导入可见 transcript，不承诺恢复原始 prompt/tool/reasoning。
- 超大文件或正在写入：逐行读取，尾部不完整行忽略并报告；不建立 watcher。
- 跨平台目录差异：使用 `os.homedir()` / `path.join()`，目录缺失返回可读结果。
- 导入覆盖正在运行的 OpenCowork session：实现阶段需验证；至少避免对正在流式运行的同一 OpenCowork 会话静默覆盖，必要时返回跳过/冲突结果。
- `messages-replaced` 事件刷新竞态：复用现有 App 监听和 resident message reload，确认导入期间 UI 与会话缓存一致。
