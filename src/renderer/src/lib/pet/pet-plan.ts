import { nanoid } from 'nanoid'
import { ipcClient } from '@renderer/lib/ipc/ipc-client'
import { IPC } from '@renderer/lib/ipc/channels'
import {
  PET_AUTOMATION_JOB_TYPE,
  PET_PLAN_DIRECTIVE_END,
  PET_PLAN_DIRECTIVE_START,
  parsePetPlanJson,
  validatePetPlanScript,
  type PetAutomationJobPayload,
  type PetPlanSchedule,
  type PetPlanScript,
  type PetPlanStep
} from '../../../../shared/pet-plan'

interface CronSchedulePayload {
  kind: 'at' | 'every' | 'cron'
  at?: number
  every?: number
  expr?: string
  tz?: string
}

interface PetCronAddPayload {
  name: string
  schedule: CronSchedulePayload
  prompt: string
  jobType: typeof PET_AUTOMATION_JOB_TYPE
  payloadJson: string
  deliveryMode: 'none'
  deleteAfterRun: false
  maxIterations: 1
  sourceSessionTitle: string
}

export interface PreparedPetPlanStep {
  stepId: string
  step: PetPlanStep
  schedule: PetPlanSchedule | { kind: 'now' }
  payload: PetAutomationJobPayload
  cron?: PetCronAddPayload
}

export interface PetPlanPreparation {
  plan: PetPlanScript
  planId: string
  steps: PreparedPetPlanStep[]
}

export interface PetPlanExtraction {
  reply: string
  plan: PetPlanScript | null
  error?: string
}

function findDirective(raw: string): { json: string } | null {
  const start = raw.indexOf(PET_PLAN_DIRECTIVE_START)
  if (start < 0) return null
  const contentStart = start + PET_PLAN_DIRECTIVE_START.length
  const end = raw.indexOf(PET_PLAN_DIRECTIVE_END, contentStart)
  if (end < 0) return null
  return { json: raw.slice(contentStart, end).trim() }
}

/** Hide the model-only plan block during streaming and in the saved chat history. */
export function stripPetPlanDirective(text: string): string {
  let visible = text
  while (true) {
    const start = visible.indexOf(PET_PLAN_DIRECTIVE_START)
    if (start < 0) return visible.trim()
    const contentStart = start + PET_PLAN_DIRECTIVE_START.length
    const end = visible.indexOf(PET_PLAN_DIRECTIVE_END, contentStart)
    if (end < 0) return visible.slice(0, start).trim()
    visible = `${visible.slice(0, start)}${visible.slice(end + PET_PLAN_DIRECTIVE_END.length)}`
  }
}

export function extractPetPlan(raw: string): PetPlanExtraction {
  const directive = findDirective(raw)
  if (!directive) return { reply: stripPetPlanDirective(raw), plan: null }

  const parsed = parsePetPlanJson(directive.json)
  if (!parsed.ok) {
    return {
      reply: stripPetPlanDirective(raw),
      plan: null,
      error: parsed.error
    }
  }
  return { reply: stripPetPlanDirective(raw), plan: parsed.value }
}

function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

function resolveAbsoluteTime(value: string | number): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const parsed = new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : null
}

function scheduleToCron(
  schedule: PetPlanSchedule,
  now: number,
  timeZone: string
): { schedule: CronSchedulePayload; normalized: PetPlanSchedule } | { error: string } {
  switch (schedule.kind) {
    case 'now':
      return { error: 'now is not a scheduled Cron step' }
    case 'delay': {
      const at = now + Math.round(schedule.delaySeconds * 1000)
      return {
        schedule: { kind: 'at', at },
        normalized: { kind: 'at', at, tz: timeZone }
      }
    }
    case 'at': {
      const at = resolveAbsoluteTime(schedule.at)
      if (!at) return { error: 'schedule.at is not a valid date' }
      if (at < now - 30_000) return { error: 'schedule.at is already in the past' }
      const tz = schedule.tz?.trim() || timeZone
      return {
        schedule: { kind: 'at', at },
        normalized: { kind: 'at', at, tz }
      }
    }
    case 'every':
      return {
        schedule: { kind: 'every', every: Math.round(schedule.everyMs) },
        normalized: schedule
      }
    case 'cron': {
      const tz = schedule.tz?.trim() || timeZone
      return {
        schedule: { kind: 'cron', expr: schedule.expr.trim(), tz },
        normalized: { kind: 'cron', expr: schedule.expr.trim(), tz }
      }
    }
  }
}

function stepDescription(step: PetPlanStep): string {
  if (step.kind === 'reminder') return `提醒：${step.text}`
  return step.label?.trim() || `宠物执行动作：${step.action}`
}

function payloadForStep(
  planId: string,
  stepId: string,
  step: PetPlanStep
): PetAutomationJobPayload {
  return {
    version: 1,
    planId,
    stepId,
    kind: step.kind,
    ...(step.kind === 'action'
      ? { action: step.action, ...(step.label ? { label: step.label } : {}) }
      : {}),
    ...(step.kind === 'reminder' ? { text: step.text } : {}),
    createdAt: Date.now()
  }
}

/** Convert the validated model output into immediate and persistent steps. */
export function preparePetPlan(
  rawPlan: unknown,
  options: { now?: number; timeZone?: string } = {}
): PetPlanPreparation | { error: string } {
  const parsed = validatePetPlanScript(rawPlan)
  if (!parsed.ok) return { error: parsed.error }

  const now = options.now ?? Date.now()
  const timeZone = options.timeZone ?? localTimeZone()
  const planId = `pet-plan-${nanoid(8)}`
  const steps: PreparedPetPlanStep[] = []

  for (let index = 0; index < parsed.value.steps.length; index += 1) {
    const step = parsed.value.steps[index]
    const stepId = `${planId}-${index + 1}`
    const schedule = step.schedule ?? { kind: 'now' as const }
    const payload = payloadForStep(planId, stepId, step)
    if (schedule.kind === 'now') {
      steps.push({ stepId, step, schedule, payload })
      continue
    }

    const cron = scheduleToCron(schedule, now, timeZone)
    if ('error' in cron) return { error: `第 ${index + 1} 步：${cron.error}` }
    steps.push({
      stepId,
      step,
      schedule: cron.normalized,
      payload,
      cron: {
        name: `宠物自动化 · ${parsed.value.title?.trim() || '聊天计划'} · ${index + 1}`,
        schedule: cron.schedule,
        prompt: stepDescription(step),
        jobType: PET_AUTOMATION_JOB_TYPE,
        payloadJson: JSON.stringify(payload),
        deliveryMode: 'none',
        deleteAfterRun: false,
        maxIterations: 1,
        sourceSessionTitle: '宠物聊天'
      }
    })
  }

  return { plan: parsed.value, planId, steps }
}

export async function persistPreparedPetPlan(
  preparation: PetPlanPreparation
): Promise<{ jobIds: string[] } | { error: string }> {
  const jobIds: string[] = []
  try {
    for (const step of preparation.steps) {
      if (!step.cron) continue
      const result = (await ipcClient.invoke(IPC.CRON_ADD, step.cron)) as {
        success?: boolean
        jobId?: string
        error?: string
      }
      if (!result.success || !result.jobId) {
        throw new Error(result.error || '计划任务创建失败')
      }
      jobIds.push(result.jobId)
    }
    return { jobIds }
  } catch (error) {
    // 计划包含多个定时步骤时，创建失败必须回滚已落盘任务，避免半截计划继续运行。
    await Promise.all(
      jobIds.map((jobId) => ipcClient.invoke(IPC.CRON_DELETE, { jobId }).catch(() => undefined))
    )
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

export function listImmediatePetPlanSteps(preparation: PetPlanPreparation): PreparedPetPlanStep[] {
  return preparation.steps.filter((step) => !step.cron)
}
