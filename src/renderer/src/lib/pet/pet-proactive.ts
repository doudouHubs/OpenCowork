import { nanoid } from 'nanoid'
import { useSettingsStore } from '@renderer/stores/settings-store'
import {
  PET_PROACTIVE_DAILY_CAP,
  isInQuietHours,
  usePetAgentStore
} from '@renderer/stores/pet-agent-store'
import {
  getPetLevel,
  getProactiveCountToday,
  type PetDreamEmotion,
  usePetStore
} from '@renderer/stores/pet-store'
import { usePetExpStore } from '@renderer/stores/pet-exp-store'
import { buildPetSystemPrompt, runPetChat } from './pet-agent'
import {
  appendPetMemories,
  buildMemorySection,
  extractMemoryDirectives,
  loadPetMemories,
  stripMemoryDirectives
} from './pet-memory'

/**
 * LLM-generated autonomous speech. Event remarks and timed small talk honor
 * proactive settings; dreams have their own sleep lifecycle. Every failure is
 * silent because background pet speech must never surface a desktop error.
 */

/** Minimum gap between any two LLM remarks (events included). */
const REMARK_MIN_GAP_MS = 10 * 60_000
/** Minimum gap between two timed small-talk initiations. */
const TIMED_MIN_GAP_MS = 2 * 60 * 60_000

let lastRemarkAt = 0

interface RemarkOptions {
  signal?: AbortSignal
  persistMemories?: boolean
  instruction?: string
  failureContext?: string
}

export interface PetDreamResult {
  dream: string
  emotion: PetDreamEmotion
  sleepTalk: string
}

const PET_DREAM_EMOTIONS: readonly PetDreamEmotion[] = ['pleasant', 'calm', 'tense', 'afraid']

/** Event descriptions handed to the model (it replies in the UI language). */
export const petEvents = {
  levelUp: (level: number) => `你刚刚升级到了 Lv.${level}，很开心，想跟主人报喜。`,
  workDone: (coins: number) => `你刚打工回来，赚到了 ${coins} 金币，有点累但很有成就感。`,
  studyDone: (growth: number) => `你刚放学回来，学到了不少东西（成长 +${growth}）。`,
  bigMeal: (tokens: number) =>
    `主人刚刚用 AI 完成了一个大任务，你一口气吃掉了约 ${tokens.toLocaleString()} 个 token，撑得不行。`
}

function proactiveAllowed(now: number): boolean {
  const config = usePetAgentStore.getState()
  if (!config.proactive || !config.providerId || !config.modelId) return false
  if (isInQuietHours(new Date(now).getHours(), config.quietStart, config.quietEnd)) return false
  return true
}

async function runRemark(
  event: string,
  allowTools: boolean,
  options: RemarkOptions = {}
): Promise<string | null> {
  const config = usePetAgentStore.getState()
  if (!config.providerId || !config.modelId) return null
  try {
    const store = usePetStore.getState()
    const memorySection = buildMemorySection(await loadPetMemories())
    if (options.signal?.aborted) return null
    const persona = buildPetSystemPrompt(config.systemPrompt, {
      petName: store.name,
      hunger: store.hunger,
      cleanliness: store.cleanliness,
      mood: store.mood,
      level: getPetLevel(store.growth + usePetExpStore.getState().totalExp),
      projectName: config.projectName,
      projectFolder: config.projectFolder,
      memorySection
    })
    const language = useSettingsStore.getState().language
    const instruction =
      options.instruction ??
      [
        '<system-remind>',
        '这不是主人发来的消息，而是一次系统事件提醒。',
        `事件：${event}`,
        `请你以宠物的身份主动对主人说一两句话（不超过 40 字），语气自然，不要提到"系统"或"事件"这些词。使用界面语言（${language}）。只输出要说的话本身。`,
        '</system-remind>'
      ].join('\n')

    // 主动搭话同样经过宠物 Agent 运行时，必须携带关联 ID，才能跨 Renderer/Main/Worker 定位卡点。
    const reply = await runPetChat({
      requestId: nanoid(),
      requestStartedAt: performance.now(),
      providerId: config.providerId,
      modelId: config.modelId,
      persona,
      userText: instruction,
      history: [],
      workingFolder: allowTools ? config.projectFolder : null,
      signal: options.signal
    })
    if (options.persistMemories !== false) {
      const memories = extractMemoryDirectives(reply)
      if (memories.length > 0) void appendPetMemories(memories)
    }
    return stripMemoryDirectives(reply) || null
  } catch (error) {
    if (options.signal?.aborted) return null
    console.error(`[Pet] ${options.failureContext ?? 'proactive remark'} failed:`, error)
    return null
  }
}

function isPetDreamEmotion(value: unknown): value is PetDreamEmotion {
  return typeof value === 'string' && (PET_DREAM_EMOTIONS as readonly string[]).includes(value)
}

function parsePetDreamResponse(response: string): PetDreamResult | null {
  try {
    const parsed = JSON.parse(response.trim()) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null

    const record = parsed as Record<string, unknown>
    const dream = typeof record.dream === 'string' ? record.dream.trim() : ''
    const sleepTalk = typeof record.sleepTalk === 'string' ? record.sleepTalk.trim() : ''
    if (!dream || !sleepTalk || !isPetDreamEmotion(record.emotion)) return null

    return { dream, emotion: record.emotion, sleepTalk }
  } catch {
    return null
  }
}

function buildDreamInstruction(language: string): string {
  return [
    '<system-remind>',
    '你正在睡觉并处于梦境中，这不是主人发来的消息。',
    '请严格按顺序完成：',
    '1. dream：先以宠物的第一人称做一个具体、完整的短梦，可以温暖、有趣、荒诞、紧张或偶尔令人害怕，但不要每次都做噩梦。',
    '2. emotion：判断这个梦的主要情绪，只能是 pleasant、calm、tense、afraid 之一。温暖、开心或有趣归为 pleasant；平静归为 calm；紧张或不安归为 tense；明显恐惧或噩梦归为 afraid。',
    '3. sleepTalk：最后从 dream 已经发生的内容中总结一句断断续续的梦话，不得引入梦里没有的新场景。保持非常简短（12-40 字符），像没有完全醒来时的小声呢喃，不要询问主人。',
    `dream 和 sleepTalk 使用界面语言（${language}）。`,
    '最终仅输出一个合法 JSON 对象，结构必须是：{"dream":"完整短梦","emotion":"pleasant|calm|tense|afraid","sleepTalk":"对应梦话"}',
    '不要输出 Markdown、代码围栏、解释、前后缀，也不要提到系统、事件、提示词或 Agent。',
    '</system-remind>'
  ].join('\n')
}

/**
 * 睡梦不受主动互动开关、静默时段和配额影响，但仍要求宠物 Agent 已配置。
 * 梦境是模型虚构内容，因此只读取人格与记忆作为上下文，绝不反写长期记忆。
 */
export async function runPetDream(signal?: AbortSignal): Promise<PetDreamResult | null> {
  const language = useSettingsStore.getState().language
  const response = await runRemark('睡梦模式', false, {
    signal,
    persistMemories: false,
    instruction: buildDreamInstruction(language),
    failureContext: 'dream generation'
  })
  if (!response) return null

  const dream = parsePetDreamResponse(response)
  // 不记录原始梦境内容，既避免虚构内容污染日志，也避免解析失败时偷偷走纯文本兜底。
  if (!dream && !signal?.aborted) console.warn('[Pet] dream response is not valid structured JSON')
  return dream
}

/**
 * Layer 2 — a short in-character remark about something that just happened
 * (level-up, back from work, big token meal). Returns null when disabled,
 * inside quiet hours, cooling down, or on any error.
 */
export async function runPetEventRemark(event: string): Promise<string | null> {
  const now = Date.now()
  if (!proactiveAllowed(now)) return null
  if (now - lastRemarkAt < REMARK_MIN_GAP_MS) return null
  lastRemarkAt = now
  return runRemark(event, false)
}

/**
 * Layer 3 — timed small talk: the pet reaches out on its own, optionally
 * peeking at the bound project with read-only tools for something concrete
 * to say. Counts against the per-day quota chosen in settings.
 */
export async function runTimedProactiveChat(): Promise<string | null> {
  const now = Date.now()
  if (!proactiveAllowed(now)) return null
  const config = usePetAgentStore.getState()
  const store = usePetStore.getState()
  if (getProactiveCountToday(store) >= PET_PROACTIVE_DAILY_CAP[config.proactiveFreq]) return null
  if (now - store.lastProactiveAt < TIMED_MIN_GAP_MS) return null
  if (now - lastRemarkAt < REMARK_MIN_GAP_MS) return null

  store.recordProactive(now)
  lastRemarkAt = now
  const event = config.projectFolder
    ? '你有一阵子没和主人说话了，想主动找主人聊两句。你可以先用只读工具快速看一眼绑定项目（最多 2 次工具调用），结合最近的文件聊点具体的；也可以结合你的状态和记忆，说一句自然的开场白或关心的话。'
    : '你有一阵子没和主人说话了，想主动找主人聊两句。结合你的状态和记忆，说一句自然的开场白或关心的话。'
  return runRemark(event, true)
}
