import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ResolvedPetAtlas } from '@renderer/lib/pet/pet-atlas-runtime'
import type { PetAtlasFrame } from '../../../../shared/pet-atlas'

interface PetAtlasFrameCanvasProps {
  atlas: ResolvedPetAtlas
  frame: PetAtlasFrame
  displayWidth: number
  displayHeight: number
  filter?: string
}

interface LoadedAtlasImage {
  key: string
  src: string
  image: HTMLImageElement
}

/**
 * 先在原始像素尺寸下裁出单帧的可见主体，再一次性缩放到设备像素。
 * 这样既不会把透明留白算入显示尺寸，也能避免整张 atlas 缩放后切帧的二次采样模糊。
 */
export function PetAtlasFrameCanvas({
  atlas,
  frame,
  displayWidth,
  displayHeight,
  filter
}: PetAtlasFrameCanvasProps): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [loadedAtlas, setLoadedAtlas] = useState<LoadedAtlasImage | null>(null)
  const pixelRatio = window.devicePixelRatio || 1
  const backingWidth = Math.max(1, Math.round(displayWidth * pixelRatio))
  const backingHeight = Math.max(1, Math.round(displayHeight * pixelRatio))

  useEffect(() => {
    let disposed = false
    const image = new Image()
    image.onload = () => {
      if (!disposed) setLoadedAtlas({ key: atlas.key, src: atlas.src, image })
    }
    image.src = atlas.src
    return () => {
      disposed = true
    }
  }, [atlas.key, atlas.src])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const context = canvas.getContext('2d')
    if (!context) return

    context.clearRect(0, 0, canvas.width, canvas.height)
    if (
      !loadedAtlas ||
      loadedAtlas.key !== atlas.key ||
      loadedAtlas.src !== atlas.src
    ) {
      return
    }

    const { subjectBounds } = frame

    // subjectBounds 是打包阶段扫描得到的非透明像素边界，运行时直接复用该唯一事实来源。
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.drawImage(
      loadedAtlas.image,
      frame.x + subjectBounds.x,
      frame.y + subjectBounds.y,
      subjectBounds.width,
      subjectBounds.height,
      0,
      0,
      backingWidth,
      backingHeight
    )
  }, [atlas.key, atlas.src, backingHeight, backingWidth, frame, loadedAtlas])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      width={backingWidth}
      height={backingHeight}
      style={{
        position: 'absolute',
        left: '50%',
        bottom: 0,
        display: 'block',
        width: displayWidth,
        height: displayHeight,
        marginLeft: -displayWidth / 2,
        filter,
        pointerEvents: 'none',
        userSelect: 'none'
      }}
    />
  )
}
