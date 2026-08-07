import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2
} from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Textarea } from '@renderer/components/ui/textarea'
import { extractPetAtlasFrameDataUrl } from '@renderer/lib/pet/pet-atlas-runtime'
import {
  PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH,
  PET_ATLAS_MAX_ACTION_LABEL_LENGTH,
  PET_ATLAS_MAX_FRAMES_PER_ACTION,
  isBuiltinPetAction,
  type PetActionId
} from '../../../../../shared/pet-atlas'
import type { PetStudioFrame, PetStudioProject, PetStudioProjectAction } from './pet-studio-model'

interface FrameArtworkProps {
  project: PetStudioProject
  frame: PetStudioFrame
  alt: string
  className?: string
}

const EMPTY_FRAMES: PetStudioFrame[] = []

function FrameArtwork({ project, frame, alt, className }: FrameArtworkProps): React.JSX.Element {
  const [src, setSrc] = useState(frame.source.kind === 'file' ? frame.source.dataUrl : '')

  useEffect(() => {
    if (frame.source.kind === 'file') {
      setSrc(frame.source.dataUrl)
      return
    }
    const atlas = project.source.atlas
    if (!atlas) {
      setSrc('')
      return
    }
    let disposed = false
    void extractPetAtlasFrameDataUrl(atlas, frame.source.pose, frame.source.frameIndex).then(
      (dataUrl) => {
        if (!disposed) setSrc(dataUrl ?? '')
      }
    )
    return () => {
      disposed = true
    }
  }, [frame.source, project.source.atlas])

  return src ? (
    <img src={src} alt={alt} draggable={false} className={className} />
  ) : (
    <Loader2 className="size-5 animate-spin text-muted-foreground" />
  )
}

interface PetActionTimelineProps {
  project: PetStudioProject
  pose: PetActionId
  selectedFrameId: string | null
  busy: boolean
  activeFrameId?: string | null
  dispatch: (action: PetStudioProjectAction) => void
  onSelectFrame: (frameId: string | null) => void
  onAddFrames: (request: { count: number; actionDescription: string }) => void
  onReplaceFrame: () => void
  onRegenerateAction: () => void
  onDeleteAction: () => void
}

export function PetActionTimeline({
  project,
  pose,
  selectedFrameId,
  busy,
  activeFrameId,
  dispatch,
  onSelectFrame,
  onAddFrames,
  onReplaceFrame,
  onRegenerateAction,
  onDeleteAction
}: PetActionTimelineProps): React.JSX.Element {
  const { t } = useTranslation('pet')
  const animation = project.animations[pose]
  const frames = animation?.frames ?? EMPTY_FRAMES
  const [playing, setPlaying] = useState(true)
  const [previewIndex, setPreviewIndex] = useState(0)
  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [addFrameCount, setAddFrameCount] = useState(1)
  const [actionDescriptionDraft, setActionDescriptionDraft] = useState('')

  useEffect(() => {
    setPreviewIndex(0)
  }, [pose])

  useEffect(() => {
    if (previewIndex < frames.length) return
    setPreviewIndex(0)
  }, [frames.length, previewIndex])

  useEffect(() => {
    if (!playing || frames.length <= 1) return
    const frame = frames[previewIndex] ?? frames[0]
    const timer = window.setTimeout(
      () => setPreviewIndex((index) => (index + 1) % frames.length),
      frame.durationMs
    )
    return () => window.clearTimeout(timer)
  }, [frames, playing, previewIndex])

  const previewFrame = frames[previewIndex] ?? null
  const selectedIndex = frames.findIndex((frame) => frame.id === selectedFrameId)
  const availableFrameCount = PET_ATLAS_MAX_FRAMES_PER_ACTION - frames.length
  const canAdd = availableFrameCount > 0
  const builtinAction = isBuiltinPetAction(pose)
  const actionLabel = builtinAction
    ? t(`poses.${pose}`, { defaultValue: pose })
    : animation?.label?.trim() || pose

  const openAddDialog = (): void => {
    setAddFrameCount(Math.min(3, availableFrameCount))
    setActionDescriptionDraft(animation?.description ?? '')
    setAddDialogOpen(true)
  }

  const submitAddFrames = (): void => {
    if (
      !Number.isInteger(addFrameCount) ||
      addFrameCount < 1 ||
      addFrameCount > availableFrameCount
    ) {
      return
    }
    onAddFrames({ count: addFrameCount, actionDescription: actionDescriptionDraft })
    setAddDialogOpen(false)
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="grid gap-4 md:grid-cols-[minmax(220px,0.75fr)_minmax(0,1.25fr)]">
        <div className="relative flex aspect-square max-h-72 min-h-52 items-center justify-center overflow-hidden rounded-md border border-border/60 bg-muted/20">
          {previewFrame ? (
            <FrameArtwork
              project={project}
              frame={previewFrame}
              alt={actionLabel}
              className="max-h-[90%] max-w-[90%] object-contain"
            />
          ) : (
            <span className="text-xs text-muted-foreground">{t('studio.editor.emptyAction')}</span>
          )}
          {frames.length > 1 ? (
            <Button
              type="button"
              size="icon-sm"
              variant="secondary"
              title={t(playing ? 'studio.editor.pausePreview' : 'studio.editor.playPreview')}
              className="absolute bottom-2 right-2"
              onClick={() => setPlaying((value) => !value)}
            >
              {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
            </Button>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-medium">{actionLabel}</p>
                <p className="text-[11px] text-muted-foreground">
                  {t('studio.editor.frameCount', {
                    count: frames.length,
                    max: PET_ATLAS_MAX_FRAMES_PER_ACTION
                  })}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || frames.length === 0}
                  onClick={onRegenerateAction}
                >
                  <RefreshCw className="size-3.5" />
                  {t('studio.editor.regenerateAction')}
                </Button>
                {!builtinAction ? (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    title={t('studio.editor.deleteAction', { defaultValue: 'Delete action' })}
                    disabled={busy}
                    onClick={onDeleteAction}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 />
                  </Button>
                ) : null}
              </div>
            </div>
            {!builtinAction ? (
              <label className="mt-3 block max-w-md space-y-1">
                <span className="text-[10px] text-muted-foreground">
                  {t('studio.editor.actionName', { defaultValue: 'Action name' })}
                </span>
                <Input
                  value={animation?.label ?? ''}
                  maxLength={PET_ATLAS_MAX_ACTION_LABEL_LENGTH}
                  disabled={busy || !animation}
                  onChange={(event) =>
                    dispatch({ type: 'set-animation-label', pose, label: event.target.value })
                  }
                  className="h-8 text-xs"
                />
              </label>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={busy || !canAdd} onClick={openAddDialog}>
              <Plus className="size-3.5" />
              {t('studio.editor.addFrame')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy || selectedIndex < 0}
              onClick={onReplaceFrame}
            >
              <Sparkles className="size-3.5" />
              {t('studio.editor.replaceFrame')}
            </Button>
          </div>

          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {t('studio.editor.timelineHint')}
          </p>
        </div>
      </div>

      <div className="flex min-h-36 gap-2 overflow-x-auto pb-2">
        {frames.map((frame, index) => {
          const selected = frame.id === selectedFrameId
          const generating = frame.id === activeFrameId
          return (
            <div
              key={frame.id}
              className={`w-28 shrink-0 rounded-md border p-1.5 transition-colors ${
                selected
                  ? 'border-primary bg-primary/5'
                  : 'border-border/60 bg-background hover:border-border'
              }`}
            >
              <button
                type="button"
                className="relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-sm bg-muted/40"
                onClick={() => onSelectFrame(frame.id)}
              >
                <FrameArtwork
                  project={project}
                  frame={frame}
                  alt={`${actionLabel} ${index + 1}`}
                  className="max-h-[92%] max-w-[92%] object-contain"
                />
                {generating ? (
                  <span className="absolute inset-0 flex items-center justify-center bg-background/70">
                    <Loader2 className="size-5 animate-spin" />
                  </span>
                ) : null}
                <span className="absolute left-1 top-1 rounded-sm bg-background/80 px-1 text-[10px] tabular-nums">
                  {index + 1}
                </span>
              </button>

              <div className="mt-1.5 flex items-center gap-1">
                <Input
                  type="number"
                  min={16}
                  max={60_000}
                  step={10}
                  aria-label={t('studio.editor.duration')}
                  value={frame.durationMs}
                  disabled={busy}
                  onChange={(event) =>
                    dispatch({
                      type: 'set-duration',
                      pose,
                      frameId: frame.id,
                      durationMs: Number(event.target.value)
                    })
                  }
                  className="h-6 px-1.5 text-[10px] tabular-nums"
                />
                <span className="text-[10px] text-muted-foreground">ms</span>
              </div>

              <div className="mt-1 flex items-center justify-between">
                <div className="flex items-center">
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    title={t('studio.editor.moveLeft')}
                    disabled={busy || index === 0}
                    onClick={() =>
                      dispatch({ type: 'move-frame', pose, frameId: frame.id, direction: -1 })
                    }
                  >
                    <ChevronLeft />
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    title={t('studio.editor.moveRight')}
                    disabled={busy || index === frames.length - 1}
                    onClick={() =>
                      dispatch({ type: 'move-frame', pose, frameId: frame.id, direction: 1 })
                    }
                  >
                    <ChevronRight />
                  </Button>
                </div>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  title={t('studio.editor.deleteFrame')}
                  className="text-muted-foreground hover:text-destructive"
                  disabled={busy || (pose === 'idle' && frames.length === 1)}
                  onClick={() => {
                    dispatch({ type: 'delete-frame', pose, frameId: frame.id })
                    if (selected)
                      onSelectFrame(frames[index + 1]?.id ?? frames[index - 1]?.id ?? null)
                  }}
                >
                  <Trash2 />
                </Button>
              </div>
            </div>
          )
        })}

        {canAdd ? (
          <button
            type="button"
            disabled={busy}
            onClick={openAddDialog}
            className="flex w-28 shrink-0 flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border/70 text-xs text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
          >
            <Plus className="size-5" />
            {t('studio.editor.addFrame')}
          </button>
        ) : null}
      </div>

      <Dialog
        open={addDialogOpen}
        onOpenChange={(open) => {
          if (!busy) setAddDialogOpen(open)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('studio.editor.addFramesTitle')}</DialogTitle>
            <DialogDescription>
              {t('studio.editor.addFramesSummary', {
                pose: actionLabel,
                max: availableFrameCount
              })}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium">{t('studio.editor.actionDescription')}</span>
              <Textarea
                value={actionDescriptionDraft}
                onChange={(event) => setActionDescriptionDraft(event.target.value)}
                placeholder={t('studio.editor.actionDescriptionPlaceholder')}
                maxLength={PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH}
                rows={4}
                className="resize-none text-sm"
              />
              <span className="block text-right text-[10px] tabular-nums text-muted-foreground">
                {actionDescriptionDraft.length}/{PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH}
              </span>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium">{t('studio.editor.addFrameCount')}</span>
              <Input
                type="number"
                min={1}
                max={availableFrameCount}
                step={1}
                value={addFrameCount}
                onChange={(event) => setAddFrameCount(Number(event.target.value))}
                className="h-9 tabular-nums"
              />
              <span className="text-[11px] leading-relaxed text-muted-foreground">
                {t('studio.editor.generationCallCount', { count: 1 })}
              </span>
            </label>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAddDialogOpen(false)}>
              {t('studio.cancel')}
            </Button>
            <Button
              type="button"
              disabled={
                !Number.isInteger(addFrameCount) ||
                addFrameCount < 1 ||
                addFrameCount > availableFrameCount
              }
              onClick={submitAddFrames}
            >
              <Plus className="size-3.5" />
              {t('studio.editor.generateFrames', { count: addFrameCount })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
