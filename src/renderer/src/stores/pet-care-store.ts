import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { ipcStorage } from '@renderer/lib/ipc/ipc-storage'

export const PET_AUTO_CARE_MIN_THRESHOLD = 5
export const PET_AUTO_CARE_MAX_THRESHOLD = 50
export const PET_AUTO_CARE_THRESHOLD_STEP = 5
export const PET_AUTO_CARE_DEFAULT_THRESHOLD = 20

export interface PetCareConfig {
  autoCareEnabled: boolean
  autoCareThreshold: number
}

interface PetCareStore extends PetCareConfig {
  setConfig: (config: Partial<PetCareConfig>) => void
}

/**
 * 配置可能来自滑块、持久化旧数据或跨窗口消息，统一归一化可避免异常值让宠物
 * 持续触发照料动作。阈值必须落在 UI 可表达的 5% 档位上。
 */
export function normalizePetAutoCareThreshold(value: number): number {
  if (!Number.isFinite(value)) return PET_AUTO_CARE_DEFAULT_THRESHOLD
  const clamped = Math.min(
    PET_AUTO_CARE_MAX_THRESHOLD,
    Math.max(PET_AUTO_CARE_MIN_THRESHOLD, value)
  )
  return Math.round(clamped / PET_AUTO_CARE_THRESHOLD_STEP) * PET_AUTO_CARE_THRESHOLD_STEP
}

export const usePetCareStore = create<PetCareStore>()(
  persist(
    (set) => ({
      autoCareEnabled: false,
      autoCareThreshold: PET_AUTO_CARE_DEFAULT_THRESHOLD,

      setConfig: (config) =>
        set({
          ...(typeof config.autoCareEnabled === 'boolean'
            ? { autoCareEnabled: config.autoCareEnabled }
            : {}),
          ...(typeof config.autoCareThreshold === 'number'
            ? { autoCareThreshold: normalizePetAutoCareThreshold(config.autoCareThreshold) }
            : {})
        })
    }),
    {
      name: 'opencowork-pet-care',
      storage: createJSONStorage(() => ipcStorage),
      partialize: (state) => ({
        autoCareEnabled: state.autoCareEnabled,
        autoCareThreshold: state.autoCareThreshold
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<PetCareConfig>
        return {
          ...currentState,
          autoCareEnabled:
            typeof persisted.autoCareEnabled === 'boolean'
              ? persisted.autoCareEnabled
              : currentState.autoCareEnabled,
          autoCareThreshold: normalizePetAutoCareThreshold(
            typeof persisted.autoCareThreshold === 'number'
              ? persisted.autoCareThreshold
              : currentState.autoCareThreshold
          )
        }
      }
    }
  )
)
