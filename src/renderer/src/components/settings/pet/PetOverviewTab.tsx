import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Switch } from '@renderer/components/ui/switch'
import { Input } from '@renderer/components/ui/input'
import { Button } from '@renderer/components/ui/button'
import { Slider } from '@renderer/components/ui/slider'
import { ipcClient } from '@renderer/lib/ipc/ipc-client'
import { CapybaraSprite } from '@renderer/components/pet/CapybaraSprite'
import { getPetLevel, usePetStore } from '@renderer/stores/pet-store'
import { usePetExpStore } from '@renderer/stores/pet-exp-store'
import {
  PET_AUTO_CARE_MAX_THRESHOLD,
  PET_AUTO_CARE_MIN_THRESHOLD,
  PET_AUTO_CARE_THRESHOLD_STEP,
  usePetCareStore,
  type PetCareConfig
} from '@renderer/stores/pet-care-store'
import { usePetWindowOpen } from './use-pet-window-open'

export function PetOverviewTab(): React.JSX.Element {
  const { t } = useTranslation('pet')
  const { open, busy, toggle } = usePetWindowOpen()

  const petName = usePetStore((s) => s.name)
  const growth = usePetStore((s) => s.growth)
  const coins = usePetStore((s) => s.coins)
  const adoptedAt = usePetStore((s) => s.adoptedAt)
  const totalExp = usePetExpStore((s) => s.totalExp)
  const autoCareEnabled = usePetCareStore((s) => s.autoCareEnabled)
  const autoCareThreshold = usePetCareStore((s) => s.autoCareThreshold)
  const [nameDraft, setNameDraft] = useState(petName)

  useEffect(() => setNameDraft(petName), [petName])

  const saveName = async (): Promise<void> => {
    const name = nameDraft.trim()
    if (!name) return
    // Pull the freshest persisted stats before writing, so a stale settings
    // window doesn't roll back progress made by the pet window.
    await usePetStore.persist.rehydrate()
    usePetStore.setState({ name })
    void ipcClient.invoke('pet:sync', { kind: 'profile', payload: { name } })
    toast.success(t('basic.saved'))
  }

  const updateCareConfig = (config: Partial<PetCareConfig>): void => {
    const store = usePetCareStore.getState()
    store.setConfig(config)
    const { autoCareEnabled: enabled, autoCareThreshold: threshold } = usePetCareStore.getState()
    // 每次都同步完整快照，防止两个 renderer 的局部更新在持久化时互相覆盖。
    void ipcClient.invoke('pet:sync', {
      kind: 'care-config',
      payload: { autoCareEnabled: enabled, autoCareThreshold: threshold }
    })
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-center rounded-2xl border border-border/60 bg-muted/30 py-6">
        <CapybaraSprite activity="idle" facing="right" mood={90} cleanliness={90} width={150} />
      </div>

      <section className="space-y-3 rounded-lg border border-border/60 bg-muted/30 p-4">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-medium">{t('panel.enable')}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t('panel.enableDesc')}</p>
          </div>
          <Switch checked={open} disabled={busy} onCheckedChange={(v) => void toggle(v)} />
        </div>
      </section>

      <section className="space-y-4 rounded-lg border border-border/60 bg-muted/30 p-4">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-medium">{t('autoCare.title')}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t('autoCare.desc')}</p>
          </div>
          <Switch
            checked={autoCareEnabled}
            onCheckedChange={(value) => updateCareConfig({ autoCareEnabled: value })}
          />
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs font-medium">{t('autoCare.threshold')}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{t('autoCare.thresholdDesc')}</p>
            </div>
            <span className="shrink-0 text-sm font-mono text-muted-foreground">
              {autoCareThreshold}%
            </span>
          </div>
          <Slider
            aria-label={t('autoCare.threshold')}
            value={[autoCareThreshold]}
            onValueChange={([value]) => updateCareConfig({ autoCareThreshold: value })}
            min={PET_AUTO_CARE_MIN_THRESHOLD}
            max={PET_AUTO_CARE_MAX_THRESHOLD}
            step={PET_AUTO_CARE_THRESHOLD_STEP}
            disabled={!autoCareEnabled}
          />
          <div className="flex items-center justify-between text-[10px] text-muted-foreground/60">
            <span>{PET_AUTO_CARE_MIN_THRESHOLD}%</span>
            <span>{PET_AUTO_CARE_MAX_THRESHOLD}%</span>
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-lg border border-border/60 bg-muted/30 p-4">
        <p className="text-sm font-medium">{t('basic.title')}</p>
        <div className="flex items-center gap-2">
          <Input
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            placeholder={t('basic.namePlaceholder')}
            maxLength={20}
            className="h-8 max-w-52 text-sm"
          />
          <Button
            size="sm"
            variant="secondary"
            className="h-8"
            disabled={!nameDraft.trim() || nameDraft.trim() === petName}
            onClick={() => void saveName()}
          >
            {t('basic.save')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {t('basic.summary', {
            level: getPetLevel(growth + totalExp),
            coins: Math.floor(coins),
            date: new Date(adoptedAt).toLocaleDateString()
          })}
        </p>
      </section>

      <p className="text-xs leading-relaxed text-muted-foreground">{t('panel.hint')}</p>
    </div>
  )
}
