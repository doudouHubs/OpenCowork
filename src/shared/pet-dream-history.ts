export const PET_DREAM_HISTORY_EMOTIONS = ['pleasant', 'calm', 'tense', 'afraid'] as const
export const PET_DREAM_HISTORY_TITLE_MAX_LENGTH = 32
export const PET_DREAM_HISTORY_PAGE_SIZE = 20
export const PET_DREAM_HISTORY_MAX_PAGE_SIZE = 50

export type PetDreamHistoryEmotion = (typeof PET_DREAM_HISTORY_EMOTIONS)[number]

/**
 * 旧记录没有 Agent 标题时使用同一套确定性规则，保证标题只生成一次并可跨进程复用。
 * 首句比直接截断整段梦境更容易扫描；Unicode 按 code point 截断，避免中文或 emoji 被拆半。
 */
export function derivePetDreamHistoryTitle(dream: string, createdAt: number): string {
  const normalized = dream.replace(/\s+/gu, ' ').trim()
  const firstSentence = normalized.split(/[。！？.!?\n]/u, 1)[0]?.trim() ?? ''
  const title = Array.from(firstSentence).slice(0, PET_DREAM_HISTORY_TITLE_MAX_LENGTH).join('')
  if (title) return title

  const date = new Date(createdAt)
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : 'Dream'
}

export function normalizePetDreamHistoryTitle(
  value: unknown,
  dream: string,
  createdAt: number
): string {
  const title = typeof value === 'string' ? value.trim() : ''
  return title && Array.from(title).length <= PET_DREAM_HISTORY_TITLE_MAX_LENGTH
    ? title
    : derivePetDreamHistoryTitle(dream, createdAt)
}

export interface PetDreamHistoryRecord {
  id: string
  createdAt: number
  title: string
  creativePrompt: string
  effectivePrompt: string
  keywords: string[]
  themeId: string | null
  themeLabel: string | null
  dream: string
  sleepTalk: string
  emotion: PetDreamHistoryEmotion | null
  selfAppears: boolean | null
  imagePath: string | null
}

export interface PetDreamHistoryPageRequest {
  page?: number
  pageSize?: number
}

export interface PetDreamHistoryPage {
  records: PetDreamHistoryRecord[]
  page: number
  pageSize: number
  total: number
  totalPages: number
  hasNext: boolean
  hasPrevious: boolean
}

export interface SavePetDreamHistoryInput {
  id?: string
  createdAt?: number
  title?: string
  creativePrompt?: string
  effectivePrompt?: string
  keywords?: string[]
  themeId?: string | null
  themeLabel?: string | null
  dream: string
  sleepTalk?: string
  emotion?: PetDreamHistoryEmotion | null
  selfAppears?: boolean | null
  imagePath?: string | null
}
