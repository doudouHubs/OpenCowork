import { useEffect, useMemo, useState } from 'react'
import { motion } from 'motion/react'
import { usePetAtlas } from './use-pet-atlas'
import { PetAtlasFrameCanvas } from './PetAtlasFrameCanvas'
import {
  getPetAtlasBehaviorActions,
  pickPetAtlasBehaviorAction
} from '@renderer/lib/pet/pet-atlas-runtime'
import type { PetActionId, PetAtlasFrame, PetPoseKey } from '../../../../shared/pet-atlas'

export type PetActivity =
  | 'idle'
  | 'walk'
  | 'sleep'
  | 'eat'
  | 'bathe'
  | 'soak'
  | 'swim'
  | 'zen'
  | 'play'
  | 'drag'
  | 'beg'
  | 'report-time'

export interface CapybaraSpriteProps {
  activity: PetActivity
  facing: 'left' | 'right'
  mood: number
  cleanliness: number
  width?: number
  /** Always render the bundled capybara, ignoring the active custom skin. */
  disableSkin?: boolean
  onMetricsChange?: (metrics: PetSpriteMetrics) => void
}

export interface PetSpriteMetrics {
  /** 所有动作共用的稳定交互范围，用于拖拽和屏幕边界计算。 */
  width: number
  height: number
  /** 当前帧实际可见主体尺寸，仅用于气泡、特效等视觉附属物定位。 */
  visibleWidth: number
  visibleHeight: number
}

interface PetFrameDisplaySize {
  width: number
  height: number
}

// Poses have different aspect ratios; normalize the on-screen body size by
// giving each pose its own display height (px) instead of a shared width.
const ACTIVITY_HEIGHT: Record<PetActivity, number> = {
  idle: 100,
  walk: 98,
  sleep: 74,
  eat: 102,
  bathe: 108,
  soak: 110,
  swim: 80,
  zen: 112,
  play: 110,
  drag: 126,
  beg: 118,
  'report-time': 100
}

// Activity -> behavior id. A behavior can own several poses and is sampled once on entry.
const ACTIVITY_BEHAVIOR: Record<PetActivity, string> = {
  idle: 'idle',
  walk: 'walk',
  sleep: 'sleep',
  eat: 'feed',
  bathe: 'bathe',
  soak: 'soak',
  swim: 'swim',
  zen: 'zen',
  play: 'play',
  drag: 'drag',
  beg: 'beg',
  'report-time': 'report-time'
}

const ACTIVITY_FALLBACK_POSE: Record<PetActivity, PetPoseKey> = {
  idle: 'idle',
  walk: 'walk',
  sleep: 'sleep',
  eat: 'eat',
  bathe: 'bathe',
  soak: 'soak',
  swim: 'swim',
  zen: 'zen',
  play: 'play',
  drag: 'held',
  beg: 'beg',
  'report-time': 'report-time'
}

/**
 * 动作高度约束的是宠物可见主体，不是 atlas 帧的透明画布。
 * 当自定义素材留白较大时，这个口径可以保证视觉大小与内置宠物一致。
 */
function getFrameDisplaySize(frame: PetAtlasFrame, displayHeight: number): PetFrameDisplaySize {
  const scale = displayHeight / frame.subjectBounds.height
  return {
    width: frame.subjectBounds.width * scale,
    height: displayHeight
  }
}

const mirror = (duration: number) => ({
  duration,
  repeat: Infinity,
  repeatType: 'mirror' as const,
  ease: 'easeInOut' as const
})

const loop = (duration: number, ease: 'easeInOut' | 'easeOut' = 'easeInOut') => ({
  duration,
  repeat: Infinity,
  ease
})

const BODY_MOTION = {
  idle: { animate: { scaleY: [1, 1.02], y: 0, rotate: 0 }, transition: mirror(1.5) },
  walk: { animate: { y: [0, -3, 0], rotate: 0, scaleY: 1 }, transition: loop(0.34) },
  sleep: { animate: { scaleY: [0.97, 1], y: 0, rotate: 0 }, transition: mirror(2) },
  eat: { animate: { rotate: [0, 2.5, 0], y: [0, 1.5, 0], scaleY: 1 }, transition: loop(0.6) },
  bathe: { animate: { y: [0, -2, 0], rotate: 0, scaleY: 1 }, transition: loop(1.2) },
  soak: { animate: { scaleY: [0.99, 1.015], y: 0, rotate: 0 }, transition: mirror(1.9) },
  swim: { animate: { y: [0, -2.5, 0], rotate: [0, 1.5, 0], scaleY: 1 }, transition: loop(1.1) },
  zen: { animate: { scaleY: [1, 1.012], y: 0, rotate: 0 }, transition: mirror(2.6) },
  play: { animate: { y: [0, -16, 0], rotate: 0, scaleY: 1 }, transition: loop(0.55, 'easeOut') },
  drag: { animate: { rotate: [-3, 3], y: 0, scaleY: 1 }, transition: mirror(0.8) },
  beg: { animate: { y: [0, -6, 0], rotate: 0, scaleY: 1 }, transition: loop(0.7) },
  // 没有专用 atlas 帧时仍保留轻微抬头动作，报时行为不会显得完全静止。
  'report-time': {
    animate: { y: [0, -2, 0], rotate: [0, 1.5, 0], scaleY: 1 },
    transition: loop(0.8)
  }
} satisfies Record<PetActivity, { animate: object; transition: object }>

/**
 * The OpenCowork capybara (brown fur, red flower on its head — see logo.webp),
 * rendered from generated pose sprites and animated with light transforms.
 */
export function CapybaraSprite({
  activity,
  facing,
  mood,
  cleanliness,
  width = 132,
  disableSkin = false,
  onMetricsChange
}: CapybaraSpriteProps): React.JSX.Element {
  const atlas = usePetAtlas(disableSkin)
  const behaviorId = ACTIVITY_BEHAVIOR[activity]
  const [behaviorAction, setBehaviorAction] = useState<PetActionId>(
    ACTIVITY_FALLBACK_POSE[activity]
  )
  const [frameIndex, setFrameIndex] = useState(0)

  // 行为切换时只抽签一次，避免每次渲染都在动作集之间跳转导致动画抖动。
  useEffect(() => {
    if (!atlas) {
      setBehaviorAction(ACTIVITY_FALLBACK_POSE[activity])
      return
    }
    setBehaviorAction(pickPetAtlasBehaviorAction(atlas, behaviorId))
  }, [activity, atlas, behaviorId])

  // activity 决定附属特效与显示尺寸，实际帧则可由行为绑定的任意自定义动作提供。
  const actionId: PetActionId = atlas ? behaviorAction : ACTIVITY_FALLBACK_POSE[activity]
  const animation = atlas
    ? (atlas.manifest.animations[actionId] ?? atlas.manifest.animations.idle)
    : null

  useEffect(() => {
    setFrameIndex(0)
  }, [atlas?.key, actionId])

  const frame = animation?.frames[Math.min(frameIndex, animation.frames.length - 1)] ?? null

  useEffect(() => {
    if (!animation || animation.frames.length <= 1 || !frame) return
    const atLastFrame = frameIndex >= animation.frames.length - 1
    if (atLastFrame && !animation.loop) return
    const timer = window.setTimeout(() => {
      setFrameIndex((current) => (current >= animation.frames.length - 1 ? 0 : current + 1))
    }, frame.durationMs)
    return () => window.clearTimeout(timer)
  }, [animation, frame, frameIndex])

  const targetDisplayHeight = ACTIVITY_HEIGHT[activity]
  const frameDisplaySize = frame
    ? getFrameDisplaySize(frame, targetDisplayHeight)
    : { width, height: targetDisplayHeight }

  const metrics = useMemo<PetSpriteMetrics>(() => {
    const maxHeight = Math.max(...Object.values(ACTIVITY_HEIGHT))
    if (!atlas) {
      return {
        width,
        height: maxHeight,
        visibleWidth: width,
        visibleHeight: targetDisplayHeight
      }
    }
    let maxWidth = 0
    for (const candidateActivity of Object.keys(ACTIVITY_BEHAVIOR) as PetActivity[]) {
      const displayHeight = ACTIVITY_HEIGHT[candidateActivity]
      const candidatePoses = getPetAtlasBehaviorActions(atlas, ACTIVITY_BEHAVIOR[candidateActivity])
      for (const candidatePose of candidatePoses) {
        const candidate = atlas.manifest.animations[candidatePose] ?? atlas.manifest.animations.idle
        for (const candidateFrame of candidate.frames) {
          maxWidth = Math.max(maxWidth, getFrameDisplaySize(candidateFrame, displayHeight).width)
        }
      }
    }
    return {
      width: Math.ceil(maxWidth),
      height: maxHeight,
      // 浮层必须跟随当前主体，而不是最大动作占位盒；睡眠等矮姿势才不会被空白顶高。
      visibleWidth: Math.ceil(frameDisplaySize.width),
      visibleHeight: frameDisplaySize.height
    }
  }, [atlas, frameDisplaySize.height, frameDisplaySize.width, targetDisplayHeight, width])

  useEffect(() => {
    onMetricsChange?.(metrics)
  }, [metrics, onMetricsChange])

  const dirty = cleanliness < 30
  const gloomy = mood < 30
  const filters: string[] = []
  if (dirty) filters.push('saturate(0.65) brightness(0.92)')
  if (gloomy) filters.push('grayscale(0.3)')

  const hasFrameSequence = (animation?.frames.length ?? 0) > 1
  // 连续帧已经包含动作变化，禁用单帧时代的形变模拟，避免两套动画叠加造成抖动和拉伸。
  const { animate: bodyAnimation, transition: bodyTransition } = hasFrameSequence
    ? {
        animate: { y: 0, rotate: 0, scaleY: 1 },
        transition: { duration: 0.12 }
      }
    : BODY_MOTION[activity]

  return (
    <div
      style={{
        width: metrics.width,
        height: metrics.height,
        position: 'relative',
        transform: facing === 'left' ? 'scaleX(-1)' : undefined,
        pointerEvents: 'none'
      }}
    >
      <motion.div
        style={{
          transformOrigin: 'center bottom',
          position: 'relative',
          width: '100%',
          height: '100%'
        }}
        animate={bodyAnimation}
        transition={bodyTransition}
      >
        {atlas && frame ? (
          <PetAtlasFrameCanvas
            atlas={atlas}
            frame={frame}
            displayWidth={frameDisplaySize.width}
            displayHeight={frameDisplaySize.height}
            filter={filters.length ? filters.join(' ') : undefined}
          />
        ) : null}

        {/* grime spots when a bath is overdue */}
        {dirty && activity !== 'bathe' ? (
          <>
            <span
              style={{
                position: 'absolute',
                left: '30%',
                top: '45%',
                width: 10,
                height: 6,
                borderRadius: '50%',
                background: '#6B4F33',
                opacity: 0.4
              }}
            />
            <span
              style={{
                position: 'absolute',
                left: '52%',
                top: '62%',
                width: 8,
                height: 5,
                borderRadius: '50%',
                background: '#6B4F33',
                opacity: 0.35
              }}
            />
          </>
        ) : null}
      </motion.div>

      {/* steam wisps while soaking in the hot spring */}
      {activity === 'soak' ? (
        <>
          {[0, 1, 2].map((i) => (
            <motion.span
              key={i}
              style={{
                position: 'absolute',
                left: `${25 + i * 22}%`,
                bottom: '70%',
                width: 12,
                height: 20,
                borderRadius: '50%',
                background: 'rgba(255, 255, 255, 0.75)',
                filter: 'blur(4px)'
              }}
              animate={{ y: [0, -34], opacity: [0.75, 0], scaleX: [1, 1.6] }}
              transition={{
                duration: 2.2 + i * 0.5,
                repeat: Infinity,
                ease: 'easeOut',
                delay: i * 0.6
              }}
            />
          ))}
        </>
      ) : null}

      {/* rising bubbles while bathing */}
      {activity === 'bathe' ? (
        <>
          {[0, 1, 2].map((i) => (
            <motion.span
              key={i}
              style={{
                position: 'absolute',
                left: `${22 + i * 26}%`,
                bottom: '55%',
                width: 8 + (i % 2) * 5,
                height: 8 + (i % 2) * 5,
                borderRadius: '50%',
                border: '1.5px solid rgba(158, 201, 232, 0.9)',
                background: 'rgba(200, 228, 248, 0.4)'
              }}
              animate={{ y: [-4, -46], opacity: [0.9, 0] }}
              transition={{
                duration: 1.7 + i * 0.4,
                repeat: Infinity,
                ease: 'easeOut',
                delay: i * 0.4
              }}
            />
          ))}
        </>
      ) : null}

      {/* floating Zzz while asleep */}
      {activity === 'sleep' ? (
        <motion.span
          style={{
            position: 'absolute',
            // 精灵容器为动作切换保留最大高度，梦泡若按容器顶部定位会与趴睡主体脱节。
            // 这里以当前帧右上角为锚点，镜像时仍会自然跟随面朝方向。
            right: (metrics.width - frameDisplaySize.width) / 2 + 8,
            bottom: frameDisplaySize.height - 8,
            fontSize: 18,
            fontWeight: 700,
            color: '#8A7358',
            transform: facing === 'left' ? 'scaleX(-1)' : undefined
          }}
          animate={{ y: [0, -14], opacity: [0.75, 0] }}
          transition={{ duration: 2.2, repeat: Infinity, ease: 'easeOut' }}
        >
          Zzz
        </motion.span>
      ) : null}
    </div>
  )
}
