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
import { usePetDreamStore } from '@renderer/stores/pet-dream-store'
import { buildPetSystemPrompt, runPetChat } from './pet-agent'
import {
  buildPetDreamInstruction,
  parsePetDreamKeywords,
  pickPetDreamTheme
} from './pet-dream-prompt'
import { PET_DREAM_SLEEP_TALK_MAX_LENGTH, countPetDreamCharacters } from './pet-dream-text'
import {
  normalizePetDreamHistoryTitle,
  PET_DREAM_HISTORY_TITLE_MAX_LENGTH
} from '../../../../shared/pet-dream-history'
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
  title: string
  emotion: PetDreamEmotion
  selfAppears: boolean
  sleepTalk: string
  creativePrompt: string
  effectivePrompt: string
  keywords: string[]
  themeId: string
  themeLabel: string
}

interface ParsedPetDreamContent {
  dream: string
  title: string
  emotion: PetDreamEmotion
  selfAppears: boolean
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
      reasoningEffort: config.reasoningEffort,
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

function parsePetDreamResponse(
  response: string,
  minSleepTalkLength: number
): ParsedPetDreamContent | null {
  try {
    const parsed = JSON.parse(response.trim()) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null

    const record = parsed as Record<string, unknown>
    const dream = typeof record.dream === 'string' ? record.dream.trim() : ''
    const title = typeof record.title === 'string' ? record.title.trim() : ''
    const sleepTalk = typeof record.sleepTalk === 'string' ? record.sleepTalk.trim() : ''
    const sleepTalkLength = countPetDreamCharacters(sleepTalk)
    if (
      !dream ||
      (title.length > 0 && countPetDreamCharacters(title) > PET_DREAM_HISTORY_TITLE_MAX_LENGTH) ||
      !sleepTalk ||
      typeof record.selfAppears !== 'boolean' ||
      !isPetDreamEmotion(record.emotion) ||
      sleepTalkLength < minSleepTalkLength ||
      sleepTalkLength > PET_DREAM_SLEEP_TALK_MAX_LENGTH
    ) {
      return null
    }

    return {
      dream,
      title: normalizePetDreamHistoryTitle(title, dream, Date.now()),
      emotion: record.emotion,
      selfAppears: record.selfAppears,
      sleepTalk
    }
  } catch {
    return null
  }
}

/**
 * 睡梦不受主动互动开关、静默时段和配额影响，但仍要求宠物 Agent 已配置。
 * 梦境是模型虚构内容，因此只读取人格与记忆作为上下文，绝不反写长期记忆。
 */
export async function runPetDream(signal?: AbortSignal): Promise<PetDreamResult | null> {
  const dreamConfig = usePetDreamStore.getState()
  // Hook 是正常入口，这里再次检查总开关，防止状态切换竞态或未来调用方绕过调度层。
  if (!dreamConfig.dreamEnabled) return null
  const language = useSettingsStore.getState().language
  // 一次睡眠梦境的重试必须沿用同一个主题，否则模型输出校验失败后会悄悄换题，
  // 既不利于诊断，也会让用户看到的梦话和实际重试方向不一致。
  const theme = pickPetDreamTheme()
  const creativePrompt = dreamConfig.prompt.trim()
  const keywords = parsePetDreamKeywords(dreamConfig.keywords)
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const effectivePrompt = buildPetDreamInstruction(
      dreamConfig.prompt,
      language,
      dreamConfig.sleepTalkMinLength,
      dreamConfig.keywords,
      theme,
      attempt > 0
    )
    const response = await runRemark('睡梦模式', false, {
      signal,
      persistMemories: false,
      instruction: effectivePrompt,
      failureContext: attempt === 0 ? 'dream generation' : 'dream generation retry'
    })
    // 请求层失败没有可纠正的模型输出，直接结束；只有结构或长度不合格才重试。
    if (!response) return null

    const dream = parsePetDreamResponse(response, dreamConfig.sleepTalkMinLength)
    if (dream) {
      return {
        ...dream,
        creativePrompt,
        effectivePrompt,
        keywords,
        themeId: theme.id,
        themeLabel: theme.label
      }
    }
    if (signal?.aborted) return null
  }

  // 不记录原始梦境内容，既避免虚构内容污染日志，也避免失败时偷偷走纯文本兜底。
  console.warn('[Pet] dream response remained invalid after one retry')
  return null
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
