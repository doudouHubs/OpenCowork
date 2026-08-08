/**
 * 宠物聊天计划的跨进程协议。
 *
 * 计划只描述“什么时候尝试什么动作”，不携带任何属性增减逻辑；真正的
 * 金币、等级、睡眠和忙碌校验仍由 renderer 的 pet-store 负责。
 */

export const PET_PLAN_VERSION = 1 as const
export const PET_PLAN_DIRECTIVE_START = '<pet-plan>'
export const PET_PLAN_DIRECTIVE_END = '</pet-plan>'
export const PET_AUTOMATION_JOB_TYPE = 'pet' as const

export const PET_PLAN_MAX_STEPS = 16
export const PET_PLAN_MAX_TEXT_LENGTH = 240
export const PET_PLAN_MAX_DELAY_SECONDS = 30 * 24 * 60 * 60
export const PET_PLAN_MIN_INTERVAL_MS = 60_000
export const PET_PLAN_MAX_INTERVAL_MS = 365 * 24 * 60 * 60_000

export const PET_PLAN_ACTIONS = ['feed', 'bathe', 'soak', 'play', 'sleep', 'work', 'study'] as const

export type PetPlanAction = (typeof PET_PLAN_ACTIONS)[number]

export type PetPlanSchedule =
  | { kind: 'now' }
  | { kind: 'delay'; delaySeconds: number }
  | { kind: 'at'; at: string | number; tz?: string }
  | { kind: 'every'; everyMs: number }
  | { kind: 'cron'; expr: string; tz?: string }

export type PetPlanStep =
  | {
      kind: 'action'
      action: PetPlanAction
      schedule?: PetPlanSchedule
      label?: string
    }
  | {
      kind: 'reminder'
      text: string
      schedule?: PetPlanSchedule
    }

export interface PetPlanScript {
  version: typeof PET_PLAN_VERSION
  title?: string
  steps: PetPlanStep[]
}

/** Stored in cron_jobs.payload_json and delivered to the pet renderer. */
export interface PetAutomationJobPayload {
  version: typeof PET_PLAN_VERSION
  planId: string
  stepId: string
  kind: 'action' | 'reminder'
  action?: PetPlanAction
  text?: string
  label?: string
  createdAt: number
}

export type PetPlanValidation = { ok: true; value: PetPlanScript } | { ok: false; error: string }

export type PetAutomationPayloadValidation =
  { ok: true; value: PetAutomationJobPayload } | { ok: false; error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isNonEmptyString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= maxLength
}

export function isPetPlanAction(value: unknown): value is PetPlanAction {
  return typeof value === 'string' && (PET_PLAN_ACTIONS as readonly string[]).includes(value)
}

function validateSchedule(value: unknown): string | null {
  if (value === undefined) return null
  if (!isRecord(value) || typeof value.kind !== 'string') {
    return 'schedule must be an object with a supported kind'
  }

  switch (value.kind) {
    case 'now':
      return null
    case 'delay':
      if (
        !isFiniteNumber(value.delaySeconds) ||
        value.delaySeconds <= 0 ||
        value.delaySeconds > PET_PLAN_MAX_DELAY_SECONDS
      ) {
        return `schedule.delaySeconds must be between 0 and ${PET_PLAN_MAX_DELAY_SECONDS}`
      }
      return null
    case 'at': {
      const at = value.at
      const validNumber = isFiniteNumber(at) && at > 0
      const validString = typeof at === 'string' && !Number.isNaN(new Date(at).getTime())
      if (!validNumber && !validString) return 'schedule.at must be a valid timestamp or ISO date'
      if (value.tz !== undefined && !isNonEmptyString(value.tz, 80)) {
        return 'schedule.tz must be a non-empty timezone'
      }
      return null
    }
    case 'every':
      if (
        !isFiniteNumber(value.everyMs) ||
        value.everyMs < PET_PLAN_MIN_INTERVAL_MS ||
        value.everyMs > PET_PLAN_MAX_INTERVAL_MS
      ) {
        return `schedule.everyMs must be between ${PET_PLAN_MIN_INTERVAL_MS} and ${PET_PLAN_MAX_INTERVAL_MS}`
      }
      return null
    case 'cron':
      if (!isNonEmptyString(value.expr, 100)) return 'schedule.expr is required'
      if (value.tz !== undefined && !isNonEmptyString(value.tz, 80)) {
        return 'schedule.tz must be a non-empty timezone'
      }
      return null
    default:
      return `unsupported schedule kind: ${value.kind}`
  }
}

/** Validate model output before it can create a persistent task. */
export function validatePetPlanScript(value: unknown): PetPlanValidation {
  if (!isRecord(value)) return { ok: false, error: 'plan must be an object' }
  if (value.version !== PET_PLAN_VERSION) {
    return { ok: false, error: `unsupported plan version: ${String(value.version)}` }
  }
  if (!Array.isArray(value.steps) || value.steps.length === 0) {
    return { ok: false, error: 'plan.steps must contain at least one step' }
  }
  if (value.steps.length > PET_PLAN_MAX_STEPS) {
    return { ok: false, error: `plan.steps cannot exceed ${PET_PLAN_MAX_STEPS} items` }
  }
  if (value.title !== undefined && !isNonEmptyString(value.title, PET_PLAN_MAX_TEXT_LENGTH)) {
    return { ok: false, error: 'plan.title is invalid' }
  }

  const steps: PetPlanStep[] = []
  for (let index = 0; index < value.steps.length; index += 1) {
    const raw = value.steps[index]
    if (!isRecord(raw) || (raw.kind !== 'action' && raw.kind !== 'reminder')) {
      return { ok: false, error: `step ${index + 1} has an unsupported kind` }
    }
    const scheduleError = validateSchedule(raw.schedule)
    if (scheduleError) return { ok: false, error: `step ${index + 1}: ${scheduleError}` }

    if (raw.kind === 'action') {
      if (!isPetPlanAction(raw.action)) {
        return { ok: false, error: `step ${index + 1} has an unsupported action` }
      }
      const label =
        raw.label === undefined
          ? undefined
          : isNonEmptyString(raw.label, PET_PLAN_MAX_TEXT_LENGTH)
            ? raw.label.trim()
            : null
      if (raw.label !== undefined && label === null) {
        return { ok: false, error: `step ${index + 1} label is invalid` }
      }
      steps.push({
        kind: 'action',
        action: raw.action,
        ...(raw.schedule ? { schedule: raw.schedule as PetPlanSchedule } : {}),
        ...(label ? { label } : {})
      })
      continue
    }

    if (!isNonEmptyString(raw.text, PET_PLAN_MAX_TEXT_LENGTH)) {
      return { ok: false, error: `step ${index + 1} reminder text is invalid` }
    }
    steps.push({
      kind: 'reminder',
      text: raw.text.trim(),
      ...(raw.schedule ? { schedule: raw.schedule as PetPlanSchedule } : {})
    })
  }

  return {
    ok: true,
    value: {
      version: PET_PLAN_VERSION,
      ...(typeof value.title === 'string' ? { title: value.title.trim() } : {}),
      steps
    }
  }
}

export function parsePetPlanJson(raw: string): PetPlanValidation {
  try {
    return validatePetPlanScript(JSON.parse(raw))
  } catch {
    return { ok: false, error: 'plan JSON is invalid' }
  }
}

export function validatePetAutomationPayload(value: unknown): PetAutomationPayloadValidation {
  if (!isRecord(value) || value.version !== PET_PLAN_VERSION) {
    return { ok: false, error: 'automation payload version is invalid' }
  }
  if (!isNonEmptyString(value.planId, 100) || !isNonEmptyString(value.stepId, 100)) {
    return { ok: false, error: 'automation payload identifiers are invalid' }
  }
  if (value.kind !== 'action' && value.kind !== 'reminder') {
    return { ok: false, error: 'automation payload kind is invalid' }
  }
  if (value.kind === 'action' && !isPetPlanAction(value.action)) {
    return { ok: false, error: 'automation payload action is invalid' }
  }
  if (value.kind === 'reminder' && !isNonEmptyString(value.text, PET_PLAN_MAX_TEXT_LENGTH)) {
    return { ok: false, error: 'automation payload text is invalid' }
  }
  if (!isFiniteNumber(value.createdAt) || value.createdAt <= 0) {
    return { ok: false, error: 'automation payload createdAt is invalid' }
  }
  const action = value.kind === 'action' && isPetPlanAction(value.action) ? value.action : undefined
  const text =
    value.kind === 'reminder' && isNonEmptyString(value.text, PET_PLAN_MAX_TEXT_LENGTH)
      ? value.text.trim()
      : undefined
  const label =
    value.label === undefined
      ? undefined
      : isNonEmptyString(value.label, PET_PLAN_MAX_TEXT_LENGTH)
        ? value.label.trim()
        : null
  if (value.label !== undefined && label === null) {
    return { ok: false, error: 'automation payload label is invalid' }
  }

  return {
    ok: true,
    value: {
      version: PET_PLAN_VERSION,
      planId: value.planId.trim(),
      stepId: value.stepId.trim(),
      kind: value.kind,
      ...(action ? { action } : {}),
      ...(text ? { text } : {}),
      ...(label ? { label } : {}),
      createdAt: value.createdAt
    }
  }
}

export function parsePetAutomationPayload(raw: string): PetAutomationPayloadValidation {
  try {
    return validatePetAutomationPayload(JSON.parse(raw))
  } catch {
    return { ok: false, error: 'automation payload JSON is invalid' }
  }
}
