# 全面将 OpenCowork 排版对齐 Codex App

## 1. Summary and scope

目标是将 OpenCowork renderer 的文字系统统一为接近本机 Codex App 的排版：字体族、中文回退、字号、字重、行高和字距在侧栏、标题、正文、输入框、按钮、菜单、弹窗、聊天消息、代码块、编辑器和终端中保持一致层级。

本次不是逐组件微调，而是建立一套 Codex 风格的语义排版令牌，再迁移现有组件。保留用户在外观设置中覆盖 UI 字体、代码字体和基础字号的能力；Codex 排版作为默认值和比例体系。

范围包括：

- 全局 UI 字体和代码字体回退链。
- 侧栏、标题栏、项目/会话列表、页面标题。
- Button、Input、Textarea、Select、Dropdown、Tabs、Dialog、Tooltip 等基础组件。
- 聊天正文、Markdown、用户消息、助手消息、输入区、工具调用和状态卡片。
- Monaco、diff viewer、syntax highlighter、local/SSH terminal 的代码排版。
- 内嵌 HTML/style 中写死的 `Inter`、固定字号和行高。
- 深色/浅色主题下保持相同排版，仅颜色由主题变量控制。

不在范围内：图标尺寸、间距系统、颜色体系、卡片圆角、窗口结构和业务行为；只有在文字对齐后发生截断/溢出时，才做必要的容器尺寸修正。

## 2. Requirements and acceptance criteria

### Functional requirements

1. Codex 基准采样
   - 优先从本机 Codex Windows App 的 Chromium/IWA 运行时取得 `getComputedStyle` 数据。
   - 采样至少覆盖：侧栏导航、项目名、会话名、页面标题、正文、输入框、普通按钮、次级标签、代码文本。
   - 记录 `font-family`、`font-size`、`font-weight`、`line-height`、`letter-spacing`。
   - 若运行时无法连接，使用用户提供的 Codex 截图和 Windows 实际字体栈拟合，并把拟合值标记为近似值。

2. 统一排版契约
   - 普通正文和侧栏文字默认字重为 400，不因活动状态自动变粗。
   - 按钮仅在 Codex 实测需要时使用 500；普通导航按钮不使用 600。
   - 标题仅按层级使用 500/600，不使用无语义的局部加粗。
   - 普通文本字距为 0；仅全大写微标签允许轻微正字距，中文标签不额外拉开。
   - 所有语义字号有对应行高，不再依赖浏览器默认 `normal`。

3. 用户设置兼容
   - `uiFontFamily`、`codeFontFamily`、`uiFontSize`、`codeFontSize` 继续生效。
   - 语义字号基于基础字号按比例计算，用户调整 UI 字号时层级同步缩放。
   - Monaco 和终端继续使用代码字体设置，不被 UI 字体覆盖。

4. 全局一致性
   - 基础 UI 组件不再各自定义冲突的默认字重。
   - Markdown、syntax highlighter、plain `pre/code` 使用同一代码排版令牌。
   - 内嵌 HTML 不再写死 `Inter`，统一引用 CSS 变量。
   - 深色/浅色切换不改变字体度量和布局。

### Acceptance criteria

- 侧栏品牌名、导航、项目名、会话名的 computed `font-weight` 符合基准矩阵，普通项不得超过 400。
- 页面标题、正文、输入框、按钮与 Codex 基准在字号、行高、字重上逐项对照；允许字体渲染导致的轻微视觉差异，不允许角色层级错位。
- 中文、英文和中英混排均无异常加粗、基线跳动、文字裁切或按钮溢出。
- UI 字号设置在最小值 12、默认值 16、放大值 20 下，关键页面无重叠和截断回归。
- `npm run typecheck`、`npm run lint`、`npm run build` 通过；预览产物包含新排版令牌。
- 浅色和深色各完成一轮关键页面截图对比。

## 3. Architecture/design and key types

### 3.1 Codex typography matrix

实施前生成一份代码内常量/注释可追踪的基准矩阵，不创建额外文档文件。推荐角色如下，最终数值由 Codex 实测校准：

| Role | Fallback baseline | Weight | Line height | Letter spacing |
| --- | --- | --- | --- | --- |
| `display` | 28px | 600 | 34px | 0 |
| `title-lg` | 20px | 600 | 26px | 0 |
| `title-md` | 16px | 600 | 22px | 0 |
| `title-sm` | 14px | 500 | 20px | 0 |
| `body` | 14px | 400 | 20px | 0 |
| `control` | 13px | 400/500 | 18px | 0 |
| `sidebar` | 13px | 400 | 20px | 0 |
| `caption` | 12px | 400 | 16px | 0 |
| `meta` | 11px | 400 | 14px | 0 |
| `micro` | 10px | 400/500 | 12px | 0 or uppercase-only positive tracking |
| `code` | user code size, default 14px | 400 | 1.5 | 0 |

Windows UI 字体默认链保持系统优先，并补明确中文回退：

```css
-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei UI',
'Microsoft YaHei', 'PingFang SC', sans-serif
```

代码字体沿用现有 `SYSTEM_CODE_FONT_STACK`，除非 Codex 运行时采样表明其 Windows 默认值不同。

### 3.2 CSS token layer

在 `src/renderer/src/assets/main.css` 中扩展现有变量：

- 基础变量继续保留：
  - `--app-ui-font-family`
  - `--app-code-font-family`
  - `--app-ui-font-size`
  - `--app-code-font-size`
- 新增语义变量：
  - `--type-display-size/line/weight/tracking`
  - `--type-title-lg-*`
  - `--type-title-md-*`
  - `--type-title-sm-*`
  - `--type-body-*`
  - `--type-control-*`
  - `--type-sidebar-*`
  - `--type-caption-*`
  - `--type-meta-*`
  - `--type-micro-*`
  - `--type-code-line`
- 数值使用 `calc(var(--app-ui-font-size) * ratio)`，保持用户字号设置联动。
- 新增语义 utility/component classes，例如 `.type-body`、`.type-control`、`.type-sidebar`、`.type-caption`、`.type-title-md`、`.type-code`。
- 不直接重定义 Tailwind 内置 `text-sm/text-xs` 的全局含义，避免第三方组件和未迁移页面同时发生不可控变化。

### 3.3 Runtime settings compatibility

`src/renderer/src/components/theme-runtime-sync.tsx` 继续只写基础字体变量。语义 token 在 CSS 中依赖基础变量，不需要扩大 Zustand 设置结构，也不引入数据库迁移。

`src/renderer/src/lib/appearance-settings.ts` 更新默认 UI 字体栈和 Codex preset 名称/值，保留已有自定义字体能力。

### 3.4 Component migration policy

- 基础组件使用语义排版类作为默认值，调用方仍可通过 `className` 覆盖。
- 页面组件按文字角色迁移，不做机械的 `text-[11px] -> text-xs` 替换。
- 活动/选中状态只改变颜色和背景，不改变字重，除非 Codex 基准明确如此。
- badge、状态计数、键盘快捷键可保留 500，但必须使用 `micro/meta` 角色。
- 中文 uppercase 标签不应用英文大写字距规则。

### 3.5 Special typography owners

- Monaco：`CodeEditor.tsx`、`MonacoDiffEditor.tsx` 继续通过 options 接收 code family/size，并补统一 line-height 或 line-height ratio。
- XTerm：`LocalTerminal.tsx`、`SshTerminal.tsx` 继续独立接收 code family/size。
- Markdown：`AssistantMessage.tsx` 的 wrapper 和 `main.css` 的 `.prose` 共同接管正文、标题、列表和 inline code。
- Syntax highlighter：移除调用方固定 `12px` 覆盖，统一由 `LazySyntaxHighlighter.tsx` 使用 code token。
- 内嵌 HTML/style string：改为 `var(--app-ui-font-family)` 和语义变量，避免 `Inter` 写死。

## 4. Step-by-step implementation

### Step 1: Capture and lock the Codex baseline

- 只读检查本机 Codex 包和运行进程，尝试通过 Chromium DevTools Protocol 或可用调试端口读取 computed styles。
- 对用户截图中可对应的控件建立采样清单。
- 将最终矩阵直接落到 `main.css` 变量定义附近的简短注释或 TypeScript 常量中，不创建独立文档。
- 若无法连接运行时，使用上表 fallback 开始，并通过并排截图迭代一次。

### Step 2: Establish global typography tokens

Files:

- `src/renderer/src/assets/main.css`
- `src/renderer/src/lib/appearance-settings.ts`
- `src/renderer/src/components/theme-runtime-sync.tsx`（仅在需要新增派生变量时修改）

Changes:

- 更新 UI 字体默认回退链，显式加入 Windows 中文字体。
- 新增完整语义 typography variables 和 utility classes。
- 为 `body` 明确默认 `font-weight`、`line-height`、`letter-spacing`。
- 为 `button/input/textarea/select` 明确继承字体族，避免平台默认控件字体泄漏。
- 清理或隔离未被 renderer 入口使用的 `base.css` 旧排版规则，确认不会双重生效；若未导入则不改。

### Step 3: Migrate foundational UI components

Files:

- `src/renderer/src/components/ui/button.tsx`
- `src/renderer/src/components/ui/input.tsx`
- `src/renderer/src/components/ui/textarea.tsx`
- `src/renderer/src/components/ui/dialog.tsx`
- `src/renderer/src/components/ui/dropdown-menu.tsx`
- `src/renderer/src/components/ui/select.tsx`
- `src/renderer/src/components/ui/tabs.tsx`
- `src/renderer/src/components/ui/tooltip.tsx`
- `src/renderer/src/components/ui/sidebar.tsx`

Changes:

- Button 默认从 `text-sm font-medium` 切换为 Codex `control` 角色；按 size variant 映射 control/caption。
- Input/Textarea 取消移动端 `text-base` 与桌面 `text-sm` 的无意分叉，使用同一 control 角色，保留防止 iOS zoom 所需的移动端例外时单独处理。
- Dialog title/description、菜单 item/label/shortcut、Select、Tabs、Tooltip 使用明确角色和行高。
- 验证 variant class 合并顺序，保证调用方显式覆盖仍有效。

### Step 4: Align shell, sidebar, title bars and settings navigation

Files:

- `src/renderer/src/components/layout/WorkspaceSidebar.tsx`
- `src/renderer/src/components/layout/TitleBar.tsx`
- `src/renderer/src/components/layout/RightPanel.tsx`
- `src/renderer/src/components/layout/SessionListPanel.tsx`（若仍存在可访问入口）
- `src/renderer/src/components/settings/SettingsPage.tsx`
- 其它主导航/页面标题组件，经静态扫描确定

Changes:

- 侧栏普通文字全部使用 `type-sidebar`，项目/会话活动态不改变字重。
- 品牌名和 section label 按 Codex 实测决定 title-sm 或 sidebar，不直接使用 `font-semibold`。
- 元数据、时间、数量、版本号使用 meta/micro。
- 页面标题统一 title 层级；移除 `tracking-tight` 等非 Codex 字距。

### Step 5: Align chat body and composer

Files:

- `src/renderer/src/components/chat/AssistantMessage.tsx`
- `src/renderer/src/components/chat/UserMessage.tsx`
- `src/renderer/src/components/chat/MessageList.tsx`
- `src/renderer/src/components/chat/InputArea.tsx`
- `src/renderer/src/components/chat/ChatHomePage.tsx`
- `src/renderer/src/components/chat/AskUserQuestionCard.tsx`
- `src/renderer/src/components/chat/LazySyntaxHighlighter.tsx`
- `src/renderer/src/assets/main.css` prose rules

Changes:

- Markdown 正文统一 body role，标题映射 title roles，列表/引用/表格建立稳定行高。
- Composer 输入文字、placeholder、工具栏按钮、模式标签使用 control/caption/meta。
- 移除 syntax highlighter 和 plain code block 的固定 `11px/12px` 覆盖。
- inline code 与 block code 分开处理，保留可读性。
- Chat home 大标题以 Codex 的空状态标题为基准，避免把营销式大标题比例带入工作界面。

### Step 6: Migrate dense cards and secondary panels

Priority files:

- `src/renderer/src/components/chat/ToolCallCard.tsx`
- `src/renderer/src/components/chat/FileChangeCard.tsx`
- `src/renderer/src/components/chat/ChangeReviewSheet.tsx`
- `src/renderer/src/components/chat/CodeDiffViewer.tsx`
- `src/renderer/src/components/chat/AgentErrorCard.tsx`
- `src/renderer/src/components/chat/ExtensionToolResultCard.tsx`
- `src/renderer/src/components/cowork/ContextPanel.tsx`
- `src/renderer/src/components/cowork/ArtifactsPanel.tsx`
- `src/renderer/src/components/cowork/AcpPanel.tsx`
- `src/renderer/src/components/cowork/CronPanel.tsx`
- `src/renderer/src/components/cowork/StepsPanel.tsx`
- `src/renderer/src/components/cowork/TeamPanel.tsx`

Changes:

- 按 title/body/caption/meta/micro 角色替换硬编码字号、字重、行高和 tracking。
- 清理 inline `fontSize`、`lineHeight`、`fontFamily`。
- 把写死的 `Inter` 替换为 `var(--app-ui-font-family)`。
- 保留日志、路径、命令、diff 等真正代码内容的 mono 字体。

### Step 7: Align editor, diff and terminal surfaces

Files:

- `src/renderer/src/components/editor/CodeEditor.tsx`
- `src/renderer/src/components/editor/MonacoDiffEditor.tsx`
- `src/renderer/src/components/terminal/LocalTerminal.tsx`
- `src/renderer/src/components/ssh/SshTerminal.tsx`
- `src/renderer/src/lib/monaco/editor-options.ts`

Changes:

- 统一 code family、size、line-height ratio 和 letter spacing。
- 确认 Monaco/XTerm 设置变更后能动态更新，必要时补 effect/updateOptions。
- 不强制 Monaco 与正文同字号；以 Codex code surface 为基准。

### Step 8: Repository-wide cleanup pass

- 扫描并分类剩余：
  - `text-[Npx]` / `text-[Nrem]`
  - `font-medium/font-semibold/font-bold`
  - `leading-*`
  - `tracking-*`
  - inline `fontSize/fontWeight/lineHeight/letterSpacing/fontFamily`
  - CSS/string 中的 `Inter`
- 仅保留有明确视觉语义或第三方 API 要求的例外，并在必要处使用简短注释说明。
- 不要求所有任意值归零；要求每个剩余值都有明确所有者和用途。

## 5. Testing strategy and risks

### Automated checks

Run after each migration batch:

```bash
npm run typecheck
npm run lint
```

Run after all batches:

```bash
npm run build
```

由于仓库没有测试套件，新增一组静态审计命令用于人工检查剩余硬编码，不新增文档文件或测试框架。

### Visual smoke matrix

Viewports:

- Desktop: 1440x900、1920x1080
- Narrow desktop: 1024x768
- Minimum practical window width

Themes:

- Light
- Dark

Font settings:

- Default Codex/System UI, UI 16 / code 14
- UI 12 / code 10
- UI 20 / code 18
- Custom UI font preset
- Custom code font preset

Screens:

- Workspace sidebar with long Chinese and English names
- Chat home and active conversation
- Long Markdown response with headings, lists, table, quote, inline code and code block
- Composer with multiline text and toolbar
- AskUserQuestion, tool call, file change and error cards
- Settings page, dialogs, dropdowns and tabs
- Monaco editor/diff and local/SSH terminal

Verification method:

- 运行 `npm run dev` 或重启 `electron-vite preview` 后使用 Playwright/截图能力采集关键页面。
- 对 Codex 和 OpenCowork 对应区域做并排截图。
- 在 DevTools/Playwright 中抽样输出 computed typography，验证实际值而非只看 className。
- 检查文字是否溢出、按钮高度是否因行高变化而跳动、中文是否出现伪粗体。

### Risks and mitigations

1. Codex runtime styles cannot be extracted
   - Mitigation: 使用截图拟合 fallback matrix，明确近似值；通过第二轮用户视觉反馈校准。

2. Global token change causes widespread layout shifts
   - Mitigation: 不重定义 Tailwind 内置 scale；新增语义 classes，按批次迁移并逐批截图。

3. User font-size settings amplify dense panels excessively
   - Mitigation: 语义 token 使用经过限制的比例；在 12/16/20 三档验证，必要时对 micro/caption 设置合理下限。

4. Chinese fallback renders heavier than Latin
   - Mitigation: Windows 链优先 `Segoe UI`，中文明确使用 `Microsoft YaHei UI`；普通文本强制 400，并检查 `font-synthesis`，必要时禁用 synthetic bold。

5. Third-party Markdown/KaTeX/Monaco/XTerm styles override tokens
   - Mitigation: 明确每个特殊区域的样式所有者；通过 computed style 抽样确认最终值。

6. Existing user changes in dirty worktree
   - Mitigation: 每批修改前检查目标文件 diff，保留字体设置和其它未提交业务改动，只做精确编辑。

7. Preview process shows stale output
   - Mitigation: 开发阶段使用 `npm run dev`；若使用 `electron-vite preview`，每次构建后重启或刷新并核对生成 asset hash。
