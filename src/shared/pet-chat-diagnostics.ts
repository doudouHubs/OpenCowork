export const PET_CHAT_DIAGNOSTIC_PHASES = [
  'send_started',
  'auth_checked',
  'request_built',
  'sidecar_wait_started',
  'main_run_received',
  'worker_run_accepted',
  'worker_run_failed',
  'main_first_stream_frame',
  'run_assigned',
  'first_stream_event',
  'completed',
  'failed',
  'timed_out',
  'ui_settled'
] as const

export type PetChatDiagnosticPhase = (typeof PET_CHAT_DIAGNOSTIC_PHASES)[number]

export interface PetChatDiagnosticEvent {
  requestId: string
  phase: PetChatDiagnosticPhase
  elapsedMs: number
  providerId?: string
  modelId?: string
  sessionId?: string
  runId?: string
  eventType?: string
  projectBound?: boolean
  imageAttached?: boolean
  errorName?: string
  errorCode?: string
  errorMessage?: string
}

const PHASES = new Set<string>(PET_CHAT_DIAGNOSTIC_PHASES)
const MAX_ID_LENGTH = 160
const MAX_ERROR_LENGTH = 300

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, maxLength) : undefined
}

function redactDiagnosticText(value: string): string {
  return value
    .replace(/(bearer\s+)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(
      /((?:api[_-]?key|access[_-]?token|authorization|token)\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,
      '$1[REDACTED]'
    )
    .replace(/([?&](?:api_key|key|token|access_token)=)[^&\s]+/gi, '$1[REDACTED]')
}

/**
 * 诊断 IPC 是一个持久化入口，因此只接受固定字段，并在 Main 进程落盘前再次脱敏。
 * 这里故意不允许任意 metadata，避免后续调用方顺手把 Prompt、消息正文或请求体写入日志。
 */
export function sanitizePetChatDiagnosticEvent(value: unknown): PetChatDiagnosticEvent | null {
  if (!isRecord(value)) return null

  const requestId = readString(value.requestId, MAX_ID_LENGTH)
  const phase = readString(value.phase, 40)
  if (!requestId || !phase || !PHASES.has(phase)) return null

  const rawElapsed = typeof value.elapsedMs === 'number' ? value.elapsedMs : 0
  const elapsedMs = Math.min(24 * 60 * 60_000, Math.max(0, Math.round(rawElapsed)))
  const event: PetChatDiagnosticEvent = {
    requestId,
    phase: phase as PetChatDiagnosticPhase,
    elapsedMs
  }

  const stringFields = [
    'providerId',
    'modelId',
    'sessionId',
    'runId',
    'eventType',
    'errorName',
    'errorCode'
  ] as const
  for (const field of stringFields) {
    const parsed = readString(value[field], MAX_ID_LENGTH)
    if (parsed) event[field] = redactDiagnosticText(parsed)
  }

  if (typeof value.projectBound === 'boolean') event.projectBound = value.projectBound
  if (typeof value.imageAttached === 'boolean') event.imageAttached = value.imageAttached

  const errorMessage = readString(value.errorMessage, MAX_ERROR_LENGTH)
  if (errorMessage) event.errorMessage = redactDiagnosticText(errorMessage)

  return event
}

/**
 * Provider 错误经常携带响应正文。诊断日志只提取稳定的错误类别和 HTTP 状态，
 * 原始 message 继续交给 UI 展示，但绝不进入持久化诊断事件。
 */
export function summarizePetChatDiagnosticError(error: unknown): {
  errorName: string
  errorCode?: string
  errorMessage: string
} {
  const errorName = error instanceof Error ? error.name || 'Error' : 'Error'
  const rawMessage = error instanceof Error ? error.message : String(error)
  const httpStatus = rawMessage.match(/\b(?:HTTP\s*)?([1-5]\d{2})\b/i)?.[1]

  if (/timed?\s*out|timeout/i.test(rawMessage)) {
    return { errorName, errorCode: 'TIMEOUT', errorMessage: 'Pet chat request timed out' }
  }
  if (/sidecar unavailable/i.test(rawMessage)) {
    return {
      errorName,
      errorCode: 'SIDECAR_UNAVAILABLE',
      errorMessage: 'Agent sidecar unavailable'
    }
  }
  if (/auth|credential|api key/i.test(rawMessage)) {
    return {
      errorName,
      errorCode: httpStatus ? `HTTP_${httpStatus}` : 'AUTH_NOT_READY',
      errorMessage: httpStatus
        ? `Pet chat authentication failed (HTTP ${httpStatus})`
        : 'Pet chat authentication is not ready'
    }
  }
  return {
    errorName,
    ...(httpStatus ? { errorCode: `HTTP_${httpStatus}` } : {}),
    errorMessage: httpStatus
      ? `Pet chat request failed (HTTP ${httpStatus})`
      : 'Pet chat request failed'
  }
}

export function getPetChatRequestId(sessionId: unknown): string | null {
  if (typeof sessionId !== 'string' || !sessionId.startsWith('pet-chat-')) return null
  return readString(sessionId.slice('pet-chat-'.length), MAX_ID_LENGTH) ?? null
}
