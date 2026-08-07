import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { ipcStorage } from '@renderer/lib/ipc/ipc-storage'

export const PET_DREAM_MIN_SLEEP_TALK_LENGTH = 5
export const PET_DREAM_MAX_SLEEP_TALK_LENGTH = 100
export const PET_DREAM_DEFAULT_SLEEP_TALK_LENGTH = 12
export const PET_DREAM_MIN_BUBBLE_DURATION_SECONDS = 5
export const PET_DREAM_MAX_BUBBLE_DURATION_SECONDS = 60
export const PET_DREAM_DEFAULT_BUBBLE_DURATION_SECONDS = 12

export interface PetDreamConfig {
  /** 做梦 Agent、情绪、绘图、气泡和语音共用的总开关，默认保持现有行为。 */
  dreamEnabled: boolean
  /** 空字符串表示使用内置随机梦境创作提示词。 */
  prompt: string
  /** 以分号分隔的梦境创作素材；运行时统一解析，避免 UI 与 Agent 各自解释格式。 */
  keywords: string
  /** Agent 生成梦话时必须满足的 Unicode 字符下限。 */
  sleepTalkMinLength: number
  /** 梦话气泡的基础停留秒数，最终时长还会叠加按字数计算的阅读时间。 */
  bubbleMinDurationSeconds: number
}

interface PetDreamStore extends PetDreamConfig {
  setConfig: (config: Partial<PetDreamConfig>) => void
}

function normalizeInteger(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

export const usePetDreamStore = create<PetDreamStore>()(
  persist(
    (set) => ({
      dreamEnabled: true,
      prompt: '',
      keywords: '',
      sleepTalkMinLength: PET_DREAM_DEFAULT_SLEEP_TALK_LENGTH,
      bubbleMinDurationSeconds: PET_DREAM_DEFAULT_BUBBLE_DURATION_SECONDS,

      setConfig: (config) =>
        set((state) => ({
          ...(typeof config.dreamEnabled === 'boolean'
            ? { dreamEnabled: config.dreamEnabled }
            : {}),
          ...(typeof config.prompt === 'string' ? { prompt: config.prompt } : {}),
          ...(typeof config.keywords === 'string' ? { keywords: config.keywords } : {}),
          ...(typeof config.sleepTalkMinLength === 'number'
            ? {
                sleepTalkMinLength: normalizeInteger(
                  config.sleepTalkMinLength,
                  PET_DREAM_MIN_SLEEP_TALK_LENGTH,
                  PET_DREAM_MAX_SLEEP_TALK_LENGTH,
                  state.sleepTalkMinLength
                )
              }
            : {}),
          ...(typeof config.bubbleMinDurationSeconds === 'number'
            ? {
                bubbleMinDurationSeconds: normalizeInteger(
                  config.bubbleMinDurationSeconds,
                  PET_DREAM_MIN_BUBBLE_DURATION_SECONDS,
                  PET_DREAM_MAX_BUBBLE_DURATION_SECONDS,
                  state.bubbleMinDurationSeconds
                )
              }
            : {})
        }))
    }),
    {
      name: 'opencowork-pet-dream',
      storage: createJSONStorage(() => ipcStorage),
      partialize: (state) => ({
        dreamEnabled: state.dreamEnabled,
        prompt: state.prompt,
        keywords: state.keywords,
        sleepTalkMinLength: state.sleepTalkMinLength,
        bubbleMinDurationSeconds: state.bubbleMinDurationSeconds
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<PetDreamConfig>
        return {
          ...currentState,
          dreamEnabled:
            typeof persisted.dreamEnabled === 'boolean'
              ? persisted.dreamEnabled
              : currentState.dreamEnabled,
          prompt: typeof persisted.prompt === 'string' ? persisted.prompt : currentState.prompt,
          keywords:
            typeof persisted.keywords === 'string' ? persisted.keywords : currentState.keywords,
          sleepTalkMinLength: normalizeInteger(
            typeof persisted.sleepTalkMinLength === 'number'
              ? persisted.sleepTalkMinLength
              : currentState.sleepTalkMinLength,
            PET_DREAM_MIN_SLEEP_TALK_LENGTH,
            PET_DREAM_MAX_SLEEP_TALK_LENGTH,
            PET_DREAM_DEFAULT_SLEEP_TALK_LENGTH
          ),
          bubbleMinDurationSeconds: normalizeInteger(
            typeof persisted.bubbleMinDurationSeconds === 'number'
              ? persisted.bubbleMinDurationSeconds
              : currentState.bubbleMinDurationSeconds,
            PET_DREAM_MIN_BUBBLE_DURATION_SECONDS,
            PET_DREAM_MAX_BUBBLE_DURATION_SECONDS,
            PET_DREAM_DEFAULT_BUBBLE_DURATION_SECONDS
          )
        }
      }
    }
  )
)
