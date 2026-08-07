import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ImageIcon, Moon, RotateCcw, Save } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Slider } from '@renderer/components/ui/slider'
import { Switch } from '@renderer/components/ui/switch'
import { Textarea } from '@renderer/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { ipcClient } from '@renderer/lib/ipc/ipc-client'
import { BUILTIN_PET_DREAM_PROMPT } from '@renderer/lib/pet/pet-dream-prompt'
import {
  PET_DREAM_MAX_BUBBLE_DURATION_SECONDS,
  PET_DREAM_MAX_SLEEP_TALK_LENGTH,
  PET_DREAM_MIN_BUBBLE_DURATION_SECONDS,
  PET_DREAM_MIN_SLEEP_TALK_LENGTH,
  usePetDreamStore,
  type PetDreamConfig
} from '@renderer/stores/pet-dream-store'
import { useProviderStore } from '@renderer/stores/provider-store'

function toModelValue(providerId: string, modelId: string): string {
  return `${providerId}::${modelId}`
}

function fromModelValue(value: string): { providerId: string; modelId: string } | null {
  const separator = value.indexOf('::')
  if (separator <= 0 || separator >= value.length - 2) return null
  return { providerId: value.slice(0, separator), modelId: value.slice(separator + 2) }
}

export function PetSleepTab(): React.JSX.Element {
  const { t } = useTranslation('pet')
  const providers = useProviderStore((state) => state.providers)
  const activeImageProviderId = useProviderStore((state) => state.activeImageProviderId)
  const activeImageModelId = useProviderStore((state) => state.activeImageModelId)
  const dreamEnabled = usePetDreamStore((state) => state.dreamEnabled)
  const prompt = usePetDreamStore((state) => state.prompt)
  const keywords = usePetDreamStore((state) => state.keywords)
  const sleepTalkMinLength = usePetDreamStore((state) => state.sleepTalkMinLength)
  const bubbleMinDurationSeconds = usePetDreamStore(
    (state) => state.bubbleMinDurationSeconds
  )
  const [dreamHydrated, setDreamHydrated] = useState(usePetDreamStore.persist.hasHydrated())
  const draftDirtyRef = useRef(false)

  const [enabledDraft, setEnabledDraft] = useState(dreamEnabled)
  const [promptDraft, setPromptDraft] = useState(prompt || BUILTIN_PET_DREAM_PROMPT)
  const [keywordsDraft, setKeywordsDraft] = useState(keywords)
  const [sleepTalkMinLengthDraft, setSleepTalkMinLengthDraft] = useState(sleepTalkMinLength)
  const [bubbleMinDurationDraft, setBubbleMinDurationDraft] = useState(
    bubbleMinDurationSeconds
  )
  const [imageSelection, setImageSelection] = useState(
    activeImageProviderId && activeImageModelId
      ? toModelValue(activeImageProviderId, activeImageModelId)
      : ''
  )

  const imageProviderGroups = useMemo(
    () =>
      providers
        .filter((provider) => provider.enabled)
        .map((provider) => ({
          provider,
          models: provider.models.filter((model) => model.enabled && model.category === 'image')
        }))
        .filter((group) => group.models.length > 0),
    [providers]
  )

  useEffect(() => {
    if (usePetDreamStore.persist.hasHydrated()) {
      setDreamHydrated(true)
      return
    }
    return usePetDreamStore.persist.onFinishHydration(() => setDreamHydrated(true))
  }, [])

  // 页签始终挂载。水合完成前先锁住编辑；完成后只同步未修改的草稿，避免覆盖用户输入。
  useEffect(() => {
    if (!dreamHydrated || draftDirtyRef.current) return
    setEnabledDraft(dreamEnabled)
    setPromptDraft(prompt || BUILTIN_PET_DREAM_PROMPT)
    setKeywordsDraft(keywords)
    setSleepTalkMinLengthDraft(sleepTalkMinLength)
    setBubbleMinDurationDraft(bubbleMinDurationSeconds)
  }, [
    bubbleMinDurationSeconds,
    dreamEnabled,
    dreamHydrated,
    keywords,
    prompt,
    sleepTalkMinLength
  ])

  useEffect(() => {
    setImageSelection(
      activeImageProviderId && activeImageModelId
        ? toModelValue(activeImageProviderId, activeImageModelId)
        : ''
    )
  }, [activeImageProviderId, activeImageModelId])

  const save = (): void => {
    if (!dreamHydrated) return
    const normalizedPrompt = promptDraft.trim()
    const nextConfig: PetDreamConfig = {
      dreamEnabled: enabledDraft,
      prompt:
        normalizedPrompt === BUILTIN_PET_DREAM_PROMPT.trim() ? '' : normalizedPrompt,
      keywords: keywordsDraft.trim(),
      sleepTalkMinLength: sleepTalkMinLengthDraft,
      bubbleMinDurationSeconds: bubbleMinDurationDraft
    }
    const selectedImage = fromModelValue(imageSelection)
    const selectedGroup = selectedImage
      ? imageProviderGroups.find((group) => group.provider.id === selectedImage.providerId)
      : null
    const selectedModel = selectedGroup?.models.find((model) => model.id === selectedImage?.modelId)

    usePetDreamStore.getState().setConfig(nextConfig)
    draftDirtyRef.current = false
    if (selectedGroup && selectedModel) {
      // provider/model 必须同一次提交，避免先切 provider 时自动归一化到另一张图模型。
      useProviderStore.setState({
        activeImageProviderId: selectedGroup.provider.id,
        activeImageModelId: selectedModel.id
      })
    }

    void ipcClient.invoke('pet:sync', {
      kind: 'dream-config',
      payload: {
        ...nextConfig,
        ...(selectedGroup && selectedModel
          ? {
              imageProviderId: selectedGroup.provider.id,
              imageModelId: selectedModel.id
            }
          : {})
      }
    })
    toast.success(t('sleep.saved'))
  }

  return (
    <div className="space-y-5">
      <p className="text-xs leading-relaxed text-muted-foreground">{t('sleep.desc')}</p>

      <section className="space-y-3 rounded-lg border border-border/60 bg-muted/30 p-4">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Moon className="size-4 text-indigo-400" />
              <p className="text-sm font-medium">{t('sleep.dreamTalk')}</p>
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
              {t('sleep.dreamTalkDesc')}
            </p>
          </div>
          <Switch
            checked={enabledDraft}
            disabled={!dreamHydrated}
            onCheckedChange={(checked) => {
              draftDirtyRef.current = true
              setEnabledDraft(checked)
            }}
          />
        </div>

        <div className="grid gap-4 border-t border-border/50 pt-3 sm:grid-cols-2">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium">{t('sleep.minLength')}</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                  {t('sleep.minLengthDesc')}
                </p>
              </div>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {t('sleep.characters', { count: sleepTalkMinLengthDraft })}
              </span>
            </div>
            <Slider
              aria-label={t('sleep.minLength')}
              value={[sleepTalkMinLengthDraft]}
              min={PET_DREAM_MIN_SLEEP_TALK_LENGTH}
              max={PET_DREAM_MAX_SLEEP_TALK_LENGTH}
              step={1}
              disabled={!dreamHydrated}
              onValueChange={([value]) => {
                draftDirtyRef.current = true
                setSleepTalkMinLengthDraft(value)
              }}
            />
            <div className="flex justify-between text-[10px] text-muted-foreground/60">
              <span>{PET_DREAM_MIN_SLEEP_TALK_LENGTH}</span>
              <span>{PET_DREAM_MAX_SLEEP_TALK_LENGTH}</span>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium">{t('sleep.bubbleDuration')}</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                  {t('sleep.bubbleDurationDesc')}
                </p>
              </div>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {t('sleep.seconds', { count: bubbleMinDurationDraft })}
              </span>
            </div>
            <Slider
              aria-label={t('sleep.bubbleDuration')}
              value={[bubbleMinDurationDraft]}
              min={PET_DREAM_MIN_BUBBLE_DURATION_SECONDS}
              max={PET_DREAM_MAX_BUBBLE_DURATION_SECONDS}
              step={1}
              disabled={!dreamHydrated}
              onValueChange={([value]) => {
                draftDirtyRef.current = true
                setBubbleMinDurationDraft(value)
              }}
            />
            <div className="flex justify-between text-[10px] text-muted-foreground/60">
              <span>{PET_DREAM_MIN_BUBBLE_DURATION_SECONDS}</span>
              <span>{PET_DREAM_MAX_BUBBLE_DURATION_SECONDS}</span>
            </div>
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-lg border border-border/60 bg-muted/30 p-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-medium">{t('sleep.prompt')}</p>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 text-xs"
            disabled={!dreamHydrated}
            onClick={() => {
              draftDirtyRef.current = true
              setPromptDraft(BUILTIN_PET_DREAM_PROMPT)
            }}
          >
            <RotateCcw className="mr-1 size-3" />
            {t('sleep.resetPrompt')}
          </Button>
        </div>
        <Textarea
          value={promptDraft}
          disabled={!dreamHydrated}
          onChange={(event) => {
            draftDirtyRef.current = true
            setPromptDraft(event.target.value)
          }}
          rows={9}
          className="text-xs leading-relaxed"
        />
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {t('sleep.promptHint')}
        </p>
        <div className="space-y-1.5 border-t border-border/50 pt-3">
          <p className="text-xs font-medium">{t('sleep.keywords')}</p>
          <Input
            value={keywordsDraft}
            disabled={!dreamHydrated}
            aria-label={t('sleep.keywords')}
            placeholder={t('sleep.keywordsPlaceholder')}
            onChange={(event) => {
              draftDirtyRef.current = true
              setKeywordsDraft(event.target.value)
            }}
            className="h-8 text-xs"
          />
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {t('sleep.keywordsHint')}
          </p>
        </div>
      </section>

      <section className="space-y-3 rounded-lg border border-border/60 bg-muted/30 p-4">
        <div className="flex items-center gap-2">
          <ImageIcon className="size-4 text-emerald-400" />
          <div>
            <p className="text-sm font-medium">{t('sleep.imageModel')}</p>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {t('sleep.imageModelDesc')}
            </p>
          </div>
        </div>
        {imageProviderGroups.length > 0 ? (
          <Select value={imageSelection} onValueChange={setImageSelection}>
            <SelectTrigger className="h-8 w-full text-xs sm:w-80">
              <SelectValue placeholder={t('sleep.selectImageModel')} />
            </SelectTrigger>
            <SelectContent>
              {imageProviderGroups.map(({ provider, models }) => (
                <SelectGroup key={provider.id}>
                  <SelectLabel className="text-[11px] font-normal text-muted-foreground">
                    {provider.name}
                  </SelectLabel>
                  {models.map((model) => (
                    <SelectItem
                      key={toModelValue(provider.id, model.id)}
                      value={toModelValue(provider.id, model.id)}
                      className="pl-6 text-xs"
                    >
                      <span className="flex min-w-0 flex-col text-left">
                        <span>{model.name}</span>
                        <span className="max-w-64 truncate text-[10px] text-muted-foreground/70">
                          {model.id}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="rounded-md border border-dashed border-border/70 px-3 py-2 text-xs text-muted-foreground">
            {t('sleep.noImageModels')}
          </p>
        )}
      </section>

      <div className="flex justify-end">
        <Button type="button" size="sm" disabled={!dreamHydrated} onClick={save}>
          <Save className="mr-1.5 size-3.5" />
          {t('sleep.save')}
        </Button>
      </div>
    </div>
  )
}
