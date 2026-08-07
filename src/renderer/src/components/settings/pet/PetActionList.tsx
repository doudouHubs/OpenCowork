import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ImageOff, Loader2 } from 'lucide-react'
import { extractPetAtlasFrameDataUrl } from '@renderer/lib/pet/pet-atlas-runtime'
import { PET_POSE_KEYS, type PetPoseKey } from '../../../../../shared/pet-atlas'
import type { PetStudioProject } from './pet-studio-model'

export interface PetActionListProps {
  project: PetStudioProject
  selectedPose: PetPoseKey
  busy: boolean
  onSelectPose: (pose: PetPoseKey) => void
}

interface PoseThumbnailProps {
  project: PetStudioProject
  pose: PetPoseKey
}

/**
 * 动作首帧可能来自新生成的本地文件，也可能仍然引用旧 atlas；统一在这里异步解析，
 * 列表本身只负责展示和切换，避免父页面被图片加载状态牵扯。
 */
function PoseThumbnail({ project, pose }: PoseThumbnailProps): React.JSX.Element {
  const frame = project.animations[pose]?.frames[0]
  const [src, setSrc] = useState<string | null>(() =>
    frame?.source.kind === 'file' ? frame.source.dataUrl : null
  )
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let disposed = false

    if (!frame) {
      setSrc(null)
      setLoading(false)
      return
    }

    if (frame.source.kind === 'file') {
      setSrc(frame.source.dataUrl)
      setLoading(false)
      return
    }

    const atlas = project.source.atlas
    if (!atlas) {
      setSrc(null)
      setLoading(false)
      return
    }

    setSrc(null)
    setLoading(true)
    void extractPetAtlasFrameDataUrl(atlas, frame.source.pose, frame.source.frameIndex).then(
      (dataUrl) => {
        if (disposed) return
        setSrc(dataUrl)
        setLoading(false)
      }
    )

    return () => {
      disposed = true
    }
  }, [frame, project.source.atlas])

  if (loading) return <Loader2 className="size-4 animate-spin text-muted-foreground" />
  if (src) {
    return (
      <img src={src} alt="" draggable={false} className="max-h-full max-w-full object-contain" />
    )
  }
  return <ImageOff className="size-4 text-muted-foreground/70" aria-hidden="true" />
}

export function PetActionList({
  project,
  selectedPose,
  busy,
  onSelectPose
}: PetActionListProps): React.JSX.Element {
  const { t } = useTranslation('pet')

  return (
    <nav aria-label={t('studio.editor.stepPoses')} className="min-w-0">
      <div className="flex flex-nowrap gap-2 overflow-x-auto pb-2 md:max-h-[min(62vh,42rem)] md:flex-col md:overflow-x-hidden md:overflow-y-auto md:pr-1">
        {PET_POSE_KEYS.map((pose) => {
          const frameCount = project.animations[pose]?.frames.length ?? 0
          const selected = pose === selectedPose
          const poseLabel = t(`poses.${pose}`, { defaultValue: pose })
          const empty = frameCount === 0

          return (
            <button
              key={pose}
              type="button"
              disabled={busy}
              aria-current={selected ? 'page' : undefined}
              aria-label={`${poseLabel} · ${t('studio.editor.totalFrames', { count: frameCount })}`}
              onClick={() => onSelectPose(pose)}
              className={`group flex w-44 shrink-0 items-center gap-2 rounded-md border p-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 md:w-full ${
                selected
                  ? 'border-primary bg-primary/10 text-foreground shadow-sm'
                  : 'border-border/60 bg-background/50 text-foreground hover:border-border hover:bg-accent/50'
              }`}
            >
              <span
                className={`flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-sm border bg-muted/30 ${
                  selected ? 'border-primary/40' : 'border-border/50'
                }`}
              >
                <PoseThumbnail project={project} pose={pose} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium">{poseLabel}</span>
                <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                  {t('studio.editor.totalFrames', { count: frameCount })}
                </span>
                {empty ? (
                  <span className="block truncate text-[10px] text-muted-foreground">
                    {t('studio.editor.emptyAction')}
                  </span>
                ) : null}
              </span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
