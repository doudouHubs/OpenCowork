import { useEffect } from 'react'
import i18n, { changeI18nLanguage } from '../../locales'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { usePetStore } from '@renderer/stores/pet-store'
import { usePetSkinStore } from '@renderer/stores/pet-skin-store'
import { usePetAgentStore } from '@renderer/stores/pet-agent-store'
import { usePetCareStore, type PetCareConfig } from '@renderer/stores/pet-care-store'
import { usePetDreamStore, type PetDreamConfig } from '@renderer/stores/pet-dream-store'
import { useProviderStore } from '@renderer/stores/provider-store'
import { ipcClient } from '@renderer/lib/ipc/ipc-client'
import { agentStream } from '@renderer/lib/ipc/agent-stream-receiver'
import { ThemeProvider } from '../theme-provider'
import { ErrorBoundary } from '../error-boundary'
import { PetView } from './PetView'

type PetDreamSyncPayload = Partial<PetDreamConfig> & {
  imageProviderId?: unknown
  imageModelId?: unknown
}

function applyDreamImageSelection(detail: PetDreamSyncPayload): void {
  if (typeof detail.imageProviderId !== 'string' || typeof detail.imageModelId !== 'string') return

  const provider = useProviderStore
    .getState()
    .providers.find((candidate) => candidate.id === detail.imageProviderId)
  const model = provider?.models.find(
    (candidate) =>
      candidate.id === detail.imageModelId &&
      candidate.enabled &&
      candidate.category === 'image'
  )
  if (!provider?.enabled || !model) return

  // 两个字段必须原子更新，否则 provider 切换时的自动归一化会短暂选中另一模型。
  useProviderStore.setState({
    activeImageProviderId: provider.id,
    activeImageModelId: model.id
  })
}

// 宠物窗口不会加载 App.tsx，必须自行挂载流接收器，否则 Main 转发的 Agent 帧无人消费。
agentStream.attach()

/**
 * Standalone root for the transparent desktop-pet window (?appView=pet).
 * Deliberately does not mount the full App tree.
 */
export function PetWindow(): React.JSX.Element {
  const theme = useSettingsStore((s) => s.theme)
  const language = useSettingsStore((s) => s.language)

  useEffect(() => {
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
    const root = document.getElementById('root')
    if (root) root.style.background = 'transparent'
  }, [])

  useEffect(() => {
    if (i18n.language !== language) {
      void changeI18nLanguage(language)
    }
  }, [language])

  // Apply skin/profile changes broadcast from the settings window.
  useEffect(() => {
    let pendingDreamHydration: (() => void) | null = null
    let pendingProviderHydration: (() => void) | null = null

    const unsubscribeSync = ipcClient.on('pet:sync-event', (payload) => {
      const event = payload as { kind?: string; payload?: unknown } | null
      if (event?.kind === 'skin') {
        // Prefer the id carried in the broadcast: re-reading storage here
        // races with the sender's async persist write and lags one change
        // behind. scan() then refreshes the pose file list from disk.
        const detail = event.payload as { activeSkinId?: string | null } | undefined
        if (detail && 'activeSkinId' in detail) {
          usePetSkinStore.setState({ activeSkinId: detail.activeSkinId ?? null })
          void usePetSkinStore.getState().scan()
        } else {
          void Promise.resolve(usePetSkinStore.persist.rehydrate()).then(() =>
            usePetSkinStore.getState().scan()
          )
        }
      } else if (event?.kind === 'agent-config') {
        void usePetAgentStore.persist.rehydrate()
      } else if (event?.kind === 'care-config') {
        // 直接应用消息中的配置，避免异步持久化尚未完成时重新读取到旧值。
        usePetCareStore.getState().setConfig((event.payload ?? {}) as Partial<PetCareConfig>)
      } else if (event?.kind === 'dream-config') {
        const detail = (event.payload ?? {}) as PetDreamSyncPayload
        // 配置快照直接应用，避免异步持久化与立即 rehydrate 之间读回旧值。
        usePetDreamStore.getState().setConfig(detail)
        if (!usePetDreamStore.persist.hasHydrated()) {
          // 极早保存可能撞上异步水合；水合后重放最新快照，防止旧持久化值反盖新设置。
          pendingDreamHydration?.()
          pendingDreamHydration = usePetDreamStore.persist.onFinishHydration(() => {
            pendingDreamHydration?.()
            pendingDreamHydration = null
            usePetDreamStore.getState().setConfig(detail)
          })
        }

        if (useProviderStore.persist.hasHydrated()) {
          applyDreamImageSelection(detail)
        } else {
          // provider 列表未水合时无法校验模型，完成后再原子应用这次选择。
          pendingProviderHydration?.()
          pendingProviderHydration = useProviderStore.persist.onFinishHydration(() => {
            pendingProviderHydration?.()
            pendingProviderHydration = null
            applyDreamImageSelection(detail)
          })
        }
      } else if (event?.kind === 'profile') {
        const name = (event.payload as { name?: string } | undefined)?.name
        if (typeof name === 'string' && name.trim()) {
          usePetStore.setState({ name: name.trim() })
        }
      }
    })

    return () => {
      unsubscribeSync()
      pendingDreamHydration?.()
      pendingProviderHydration?.()
    }
  }, [])

  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme={theme}>
        <PetView />
      </ThemeProvider>
    </ErrorBoundary>
  )
}
