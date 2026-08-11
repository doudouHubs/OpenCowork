import { useEffect, useEffectEvent } from 'react'
import { drawPetDream } from '@renderer/lib/pet/pet-dream-image'
import { savePetDreamHistory } from '@renderer/lib/pet/pet-dream-history'
import { runPetDream } from '@renderer/lib/pet/pet-proactive'
import { speakPetText, stopPetSpeech } from '@renderer/lib/pet/pet-voice'
import { usePetStore } from '@renderer/stores/pet-store'

export const PET_DREAM_MIN_DELAY_MS = 10_000
export const PET_DREAM_MAX_DELAY_MS = 3 * 60_000

export function getRandomPetDreamDelay(random: () => number = Math.random): number {
  const ratio = Math.min(1, Math.max(0, random()))
  return Math.round(
    PET_DREAM_MIN_DELAY_MS + ratio * (PET_DREAM_MAX_DELAY_MS - PET_DREAM_MIN_DELAY_MS)
  )
}

export interface PetDreamPresentation {
  text: string
  imagePath?: string
}

interface UsePetDreamOptions {
  active: boolean
  paused: boolean
  onDream: (presentation: PetDreamPresentation) => void
  onDreamEnd: () => void
}

/**
 * 每个睡眠会话只维护一个定时器和一个 Agent 请求。下一次梦话必须等当前请求结束后
 * 再排期，从结构上杜绝慢请求导致的梦话并发和醒来后的迟到气泡。
 */
export function usePetDream({ active, paused, onDream, onDreamEnd }: UsePetDreamOptions): void {
  const emitDream = useEffectEvent(onDream)
  const endDream = useEffectEvent(onDreamEnd)

  useEffect(() => {
    if (!active || paused) {
      endDream()
      return
    }

    let cancelled = false
    let timer: number | null = null
    let requestController: AbortController | null = null
    let speechController: AbortController | null = null
    let dreamSpeechActive = false

    async function runDream(): Promise<void> {
      requestController = new AbortController()
      const signal = requestController.signal

      try {
        const dream = await runPetDream(signal)
        if (cancelled || signal.aborted || !dream) return

        const store = usePetStore.getState()
        // React effect 清理可能比 store 状态切换晚一个提交周期，展示前直接读取事实状态，
        // 防止已醒来的宠物出现迟到梦话；store 内部还会二次校验心情写入。
        if (!store.sleeping) return
        store.applyDreamEmotion(dream.emotion)

        // 用户选择图文同时出现，因此先等待绘图；绘图是增强层，失败或超时后降级纯梦话。
        const imagePath = await drawPetDream(dream, signal)
        if (cancelled || signal.aborted || !usePetStore.getState().sleeping) return

        // 图片只是梦境记录的增强层；即使绘图模型不可用，也必须先把文字梦境落到独立数据库。
        try {
          await savePetDreamHistory({
            createdAt: Date.now(),
            title: dream.title,
            creativePrompt: dream.creativePrompt,
            effectivePrompt: dream.effectivePrompt,
            keywords: dream.keywords,
            themeId: dream.themeId,
            themeLabel: dream.themeLabel,
            dream: dream.dream,
            sleepTalk: dream.sleepTalk,
            emotion: dream.emotion,
            selfAppears: dream.selfAppears,
            imagePath
          })
        } catch (error) {
          // 历史展示失败不能吞掉当前梦话；下一次睡眠仍可继续生成记录。
          console.warn('[Pet] failed to save dream history:', error)
        }

        emitDream({ text: dream.sleepTalk, ...(imagePath ? { imagePath } : {}) })

        // 新梦话开始时终止上一句尚未完成的合成或播放，避免短随机间隔造成语音重叠。
        speechController?.abort()
        const currentSpeechController = new AbortController()
        speechController = currentSpeechController
        dreamSpeechActive = true
        void speakPetText(dream.sleepTalk, currentSpeechController.signal).finally(() => {
          if (speechController !== currentSpeechController) return
          speechController = null
          dreamSpeechActive = false
        })
      } catch (error) {
        // Agent 正常失败会在下层被转为 null；这里兜住意外拒绝，不能让整个睡眠会话停摆。
        if (!signal.aborted) console.error('[Pet] dream scheduler failed:', error)
      } finally {
        if (requestController?.signal === signal) requestController = null
        scheduleNext()
      }
    }

    function scheduleNext(): void {
      if (cancelled) return
      timer = window.setTimeout(() => {
        timer = null
        void runDream()
      }, getRandomPetDreamDelay())
    }

    scheduleNext()

    return () => {
      cancelled = true
      if (timer !== null) window.clearTimeout(timer)
      requestController?.abort()
      speechController?.abort()
      if (dreamSpeechActive) stopPetSpeech()
      endDream()
    }
  }, [active, paused])
}
