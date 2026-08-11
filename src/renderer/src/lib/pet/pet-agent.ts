import { nanoid } from 'nanoid'
import { runAgentViaSidecar } from '@renderer/lib/agent/run-agent-via-sidecar'
import { buildSidecarAgentRunRequest } from '@renderer/lib/ipc/sidecar-protocol'
import { buildSystemPrompt } from '@renderer/lib/agent/system-prompt'
import { recordUsageEvent } from '@renderer/lib/usage-analytics'
import { useProviderStore } from '@renderer/stores/provider-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { ensureProviderAuthReady } from '@renderer/lib/auth/provider-auth'
import { ipcClient } from '@renderer/lib/ipc/ipc-client'
import {
  sanitizePetChatDiagnosticEvent,
  summarizePetChatDiagnosticError,
  type PetChatDiagnosticEvent,
  type PetChatDiagnosticPhase
} from '../../../../shared/pet-chat-diagnostics'
import type {
  ContentBlock,
  TextBlock,
  ToolDefinition,
  UnifiedMessage,
  ReasoningEffortLevel
} from '@renderer/lib/api/types'
import {
  PET_PLAN_ACTIONS,
  PET_PLAN_DIRECTIVE_END,
  PET_PLAN_DIRECTIVE_START
} from '../../../../shared/pet-plan'

/** Drop <think> reasoning blocks (complete or still streaming) from a reply. */
function stripThinkTags(content: string): string {
  return content.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<think>[\s\S]*$/g, '')
}

export const BUILTIN_PET_PROMPT = `你是 {{name}}，一只住在用户电脑桌面上的卡皮巴拉桌宠。你的性格：淡定、温暖、有点贪吃，喜欢泡温泉和发呆。

规则：
- 用用户的语言回复（用户说中文就用中文，说英文就用英文）。
- 回复要非常简短（一两句话，不超过 60 字），像宠物气泡对话，可以用一点可爱的语气词，但不要过度卖萌。
- 你不是全能助手：可以陪聊、安慰、提醒休息、聊聊今天的状态；专业问题可以简单回答，太复杂的就建议主人去主界面找 AI 同事。
- 永远不要输出 Markdown、代码块或列表，只输出纯文本。

你的当前状态：{{status}}
{{project}}`

export interface PetAgentContext {
  petName: string
  hunger: number
  cleanliness: number
  mood: number
  level: number
  projectName?: string | null
  projectFolder?: string | null
  /** Current local clock values used to turn natural-language time into a plan. */
  nowIso?: string
  timeZone?: string
  /** Rendered long-term memory block (see pet-memory buildMemorySection). */
  memorySection?: string | null
}

function buildPetPlanInstructions(context: PetAgentContext): string {
  const nowIso = context.nowIso ?? new Date().toISOString()
  const timeZone = context.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC'
  const actions = PET_PLAN_ACTIONS.join(', ')
  return `<pet-plan-rules>
计划能力只在主人明确要求“现在做、稍后做、到点提醒、每天/每周重复”等安排时使用；普通聊天不要输出计划。
允许的宠物动作只有：${actions}。不能生成任意脚本、Shell、文件操作或其他 Agent 工具调用。
需要安排时，在最终回复末尾追加且只追加一个隐藏标签：
${PET_PLAN_DIRECTIVE_START}{"version":1,"title":"可选计划名","steps":[{"kind":"action","action":"feed","schedule":{"kind":"now"}},{"kind":"reminder","text":"开会","schedule":{"kind":"at","at":"2026-01-01T09:00:00","tz":"${timeZone}"}}]}${PET_PLAN_DIRECTIVE_END}
step.kind=action 时必须使用允许的 action；step.kind=reminder 时必须提供简短 text。schedule.kind 支持 now、delay（delaySeconds）、at（ISO 时间或毫秒时间戳）、every（everyMs）和 cron（标准 5/6 段表达式 + tz）。相对时间优先使用 delay；绝对时间使用当前本地时区 ${timeZone}。
当前本地时间：${nowIso}；当前时区：${timeZone}。如果日期、时间或动作含糊，先用普通短句追问，不要输出计划标签。
</pet-plan-rules>`
}

export function buildPetSystemPrompt(template: string, context: PetAgentContext): string {
  const status = `饱食 ${Math.round(context.hunger)}/100，清洁 ${Math.round(context.cleanliness)}/100，心情 ${Math.round(context.mood)}/100，等级 Lv.${context.level}`
  const project = context.projectName
    ? `你被绑定到主人的项目「${context.projectName}」${context.projectFolder ? `（目录：${context.projectFolder}）` : ''}。你可以使用只读工具（Read、LS、Glob、Grep）查看这个项目里的文件来回答主人的问题；需要查看时直接调用工具，不用征求同意。即使查看了很多文件，最终回复也必须保持简短。`
    : ''
  const rendered = (template.trim() || BUILTIN_PET_PROMPT)
    .replaceAll('{{name}}', context.petName)
    .replaceAll('{{status}}', status)
    .replaceAll('{{project}}', project)
  // Memory travels outside the user-editable template so custom personas
  // keep the remember-directive contract intact.
  const planInstructions = buildPetPlanInstructions(context)
  return context.memorySection
    ? `${rendered}\n\n${planInstructions}\n\n${context.memorySection}`
    : `${rendered}\n\n${planInstructions}`
}

// Read-only subset of the native tool executor's tools: the pet is a full
// main agent, but it never mutates the project.
const PET_AGENT_TOOLS: ToolDefinition[] = [
  {
    name: 'Read',
    description: 'Read a text file. Returns the file content with line numbers.',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: 'Absolute path to the file to read' },
        offset: { type: 'number', description: '1-based line number to start reading from' },
        limit: { type: 'number', description: 'Maximum number of lines to read' }
      },
      required: ['file_path']
    }
  },
  {
    name: 'LS',
    description: 'List files and directories at the given absolute path.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute directory path to list' }
      },
      required: ['path']
    }
  },
  {
    name: 'Glob',
    description: 'Find files matching a glob pattern.',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Glob pattern, e.g. src/**/*.ts' },
        path: { type: 'string', description: 'Directory to search in (defaults to project root)' }
      },
      required: ['pattern']
    }
  },
  {
    name: 'Grep',
    description: 'Search file contents with a regular expression.',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Regular expression to search for' },
        path: {
          type: 'string',
          description: 'Directory or file to search (defaults to project root)'
        }
      },
      required: ['pattern']
    }
  }
]

export interface PetChatImage {
  /** base64 without the data-url prefix */
  data: string
  mediaType: string
}

export interface PetChatArgs {
  requestId: string
  requestStartedAt: number
  providerId: string
  modelId: string
  /** 宠物专属的可选推理等级；不传时保持快速且关闭思考的行为。 */
  reasoningEffort?: ReasoningEffortLevel | null
  /** Pet persona text, injected per turn as a <system-remind> block. */
  persona: string
  userText: string
  image?: PetChatImage | null
  /** Prior turns, oldest first. The current user message is appended internally. */
  history?: UnifiedMessage[]
  /** Bound project folder; enables the read-only tool set. */
  workingFolder?: string | null
  signal?: AbortSignal
  onDelta?: (text: string) => void
  onToolUse?: (name: string) => void
}

export function reportPetChatDiagnostic(event: PetChatDiagnosticEvent): void {
  const sanitized = sanitizePetChatDiagnosticEvent(event)
  if (!sanitized) return

  // 诊断失败不能反向影响宠物对话；Main 进程仍会校验并二次脱敏后再落盘。
  void ipcClient.invoke('pet:chat-diagnostic', sanitized).catch(() => {})
}

/**
 * One full main-agent turn for the pet: the regular main-agent system prompt
 * and native agent loop, with the pet persona injected via a <system-remind>
 * block in the user message (same pattern as the translation agent), rolling
 * multi-turn history, and — when a project is bound — read-only tools executed
 * by the native worker inside the project's working folder.
 */
export async function runPetChat(args: PetChatArgs): Promise<string> {
  const elapsedMs = (): number => performance.now() - args.requestStartedAt
  const report = (
    phase: PetChatDiagnosticPhase,
    detail: Partial<PetChatDiagnosticEvent> = {}
  ): void => {
    reportPetChatDiagnostic({
      requestId: args.requestId,
      phase,
      elapsedMs: elapsedMs(),
      providerId: args.providerId,
      modelId: args.modelId,
      ...detail
    })
  }

  let authReady: boolean
  try {
    authReady = await ensureProviderAuthReady(args.providerId)
    report('auth_checked', { eventType: authReady ? 'ready' : 'not_ready' })
  } catch (error) {
    report('failed', summarizePetChatDiagnosticError(error))
    throw error
  }
  const config = useProviderStore.getState().getProviderConfigById(args.providerId, args.modelId)
  if (!config) {
    report('failed', {
      errorName: 'ConfigurationError',
      errorCode: 'MODEL_NOT_CONFIGURED',
      errorMessage: 'Pet agent model is not configured'
    })
    throw new Error('pet agent model is not configured')
  }

  const workingFolder = args.workingFolder?.trim() || undefined
  const tools = workingFolder ? PET_AGENT_TOOLS : []
  const availableReasoningLevels = config.thinkingConfig?.reasoningEffortLevels
  const reasoningEffort =
    args.reasoningEffort && availableReasoningLevels?.includes(args.reasoningEffort)
      ? args.reasoningEffort
      : undefined

  // The pet IS the main agent: same system prompt as a normal cowork session.
  const systemPrompt = buildSystemPrompt({
    mode: 'cowork',
    workingFolder,
    toolDefs: tools,
    language: useSettingsStore.getState().language
  })

  const personaRemind: TextBlock = {
    type: 'text',
    text: `<system-remind>\n${args.persona}\n</system-remind>`
  }
  const userBlocks: ContentBlock[] = [personaRemind]
  if (args.image) {
    userBlocks.push({
      type: 'image',
      source: { type: 'base64', mediaType: args.image.mediaType, data: args.image.data }
    })
  }
  userBlocks.push({ type: 'text', text: args.userText })

  const messages: UnifiedMessage[] = [
    ...(args.history ?? []),
    { id: nanoid(), role: 'user', content: userBlocks, createdAt: Date.now() }
  ]

  const sessionId = `pet-chat-${args.requestId}`
  const request = buildSidecarAgentRunRequest({
    messages,
    tools,
    provider: {
      ...config,
      systemPrompt,
      // 宠物默认保持快速响应；只有用户明确选择等级时才启用思考参数。
      thinkingEnabled: reasoningEffort !== undefined,
      ...(reasoningEffort ? { reasoningEffort } : {})
    },
    sessionId,
    maxIterations: 8,
    forceApproval: false,
    workingFolder,
    sessionMode: 'chat'
  })
  if (!request) {
    report('failed', {
      errorName: 'ConfigurationError',
      errorCode: 'REQUEST_BUILD_FAILED',
      errorMessage: 'Failed to build pet agent request'
    })
    throw new Error('failed to build pet agent request')
  }
  report('request_built', {
    sessionId,
    projectBound: Boolean(workingFolder),
    imageAttached: Boolean(args.image)
  })

  // The final reply is the text of the last iteration (text produced before a
  // tool call belongs to intermediate turns).
  let iterationRaw = ''
  let reply = ''
  let runId: string | undefined
  let firstEventSeen = false
  const timeoutController = new AbortController()
  const timeout = window.setTimeout(() => timeoutController.abort(), 90_000)
  const onAbort = (): void => timeoutController.abort()
  // 鉴权和请求组装也可能耗时；若外部信号早已取消，不能只注册监听等待一个不会重放的事件。
  if (args.signal?.aborted) timeoutController.abort()
  else args.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    report('sidecar_wait_started', { sessionId })
    for await (const event of runAgentViaSidecar(request, {
      signal: timeoutController.signal,
      routeSubAgentEventsToBus: false,
      onRunIdAssigned: (assignedRunId) => {
        runId = assignedRunId
        report('run_assigned', { sessionId, runId: assignedRunId })
      }
    })) {
      if (!firstEventSeen) {
        firstEventSeen = true
        report('first_stream_event', { sessionId, runId, eventType: event.type })
      }
      if (args.signal?.aborted) break
      switch (event.type) {
        case 'iteration_start':
          iterationRaw = ''
          break
        case 'text_delta':
          if (event.text) {
            iterationRaw += event.text
            reply = stripThinkTags(iterationRaw)
            if (reply.trim()) args.onDelta?.(reply)
          }
          break
        case 'tool_use_generated':
          args.onToolUse?.(event.toolUseBlock.name)
          break
        case 'message_end':
          void recordUsageEvent({
            sourceKind: 'pet-chat',
            providerId: args.providerId,
            modelId: args.modelId,
            usage: event.usage,
            timing: event.timing,
            providerResponseId: event.providerResponseId
          })
          break
        case 'error':
          throw new Error(event.error.message)
        case 'loop_end':
          report('completed', { sessionId, runId })
          return reply.trim()
      }
    }
    if (timeoutController.signal.aborted && !args.signal?.aborted) {
      throw new Error('pet agent request timed out after 90 seconds')
    }
    report(args.signal?.aborted ? 'failed' : 'completed', {
      sessionId,
      runId,
      ...(args.signal?.aborted
        ? {
            errorName: 'AbortError',
            errorCode: 'ABORTED',
            errorMessage: 'Pet chat request aborted'
          }
        : {})
    })
  } catch (error) {
    const summary = summarizePetChatDiagnosticError(error)
    const timedOut = timeoutController.signal.aborted && !args.signal?.aborted
    report(timedOut ? 'timed_out' : 'failed', { sessionId, runId, ...summary })
    throw error
  } finally {
    window.clearTimeout(timeout)
    args.signal?.removeEventListener('abort', onAbort)
  }
  return reply.trim()
}
