import type { PetSpriteBounds } from '../../shared/pet-sprite-normalization'

export interface PetSpriteBitmapNormalizationResult {
  bitmap: Buffer
  width: number
  height: number
  subjectBounds: PetSpriteBounds
}

const BOUND_ALPHA_THRESHOLD = 1
const EDGE_FRAGMENT_ALPHA_THRESHOLD = 8
const LOW_ALPHA_EFFECT_THRESHOLD = 64
const EDGE_FRAGMENT_MAX_AREA_RATIO = 0.04
const EDGE_FRAGMENT_MIN_AREA = 64
const EDGE_FRAGMENT_MAX_SPAN_RATIO = 0.12
const EDGE_FRAGMENT_MIN_SPAN = 16

interface EdgeComponent {
  pixels: number[]
  area: number
  width: number
  height: number
  minimumAlpha: number
  touches: {
    left: boolean
    right: boolean
    top: boolean
    bottom: boolean
  }
}

function removeEdgeBleedFragments(bitmap: Buffer, width: number, height: number): Buffer {
  const pixelCount = width * height
  const visited = new Uint8Array(pixelCount)
  const queue = new Int32Array(pixelCount)
  const edgeComponents: EdgeComponent[] = []
  let largestArea = 0

  const isVisible = (pixel: number): boolean =>
    bitmap[pixel * 4 + 3] > EDGE_FRAGMENT_ALPHA_THRESHOLD

  // 先按 8 邻域收集主体和贴边区域；只暂存贴边区域的像素，避免为大主体复制整张图。
  for (let start = 0; start < pixelCount; start += 1) {
    if (visited[start] || !isVisible(start)) continue

    let head = 0
    let tail = 0
    let minX = width
    let minY = height
    let maxX = -1
    let maxY = -1
    let minimumAlpha = 255
    const touches = { left: false, right: false, top: false, bottom: false }
    visited[start] = 1
    queue[tail] = start
    tail += 1

    while (head < tail) {
      const pixel = queue[head]
      head += 1
      const x = pixel % width
      const y = Math.floor(pixel / width)
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
      minimumAlpha = Math.min(minimumAlpha, bitmap[pixel * 4 + 3])
      if (x === 0) touches.left = true
      if (x === width - 1) touches.right = true
      if (y === 0) touches.top = true
      if (y === height - 1) touches.bottom = true

      for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
        for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
          if (offsetX === 0 && offsetY === 0) continue
          const neighborX = x + offsetX
          const neighborY = y + offsetY
          if (neighborX < 0 || neighborX >= width || neighborY < 0 || neighborY >= height) {
            continue
          }
          const neighbor = neighborY * width + neighborX
          if (visited[neighbor] || !isVisible(neighbor)) continue
          visited[neighbor] = 1
          queue[tail] = neighbor
          tail += 1
        }
      }
    }

    largestArea = Math.max(largestArea, tail)
    if (touches.left || touches.right || touches.top || touches.bottom) {
      edgeComponents.push({
        pixels: Array.from(queue.subarray(0, tail)),
        area: tail,
        width: maxX - minX + 1,
        height: maxY - minY + 1,
        minimumAlpha,
        touches
      })
    }
  }

  const maxArea = Math.max(
    EDGE_FRAGMENT_MIN_AREA,
    Math.floor(pixelCount * EDGE_FRAGMENT_MAX_AREA_RATIO)
  )
  const maxSpan = Math.max(
    EDGE_FRAGMENT_MIN_SPAN,
    Math.round(Math.min(width, height) * EDGE_FRAGMENT_MAX_SPAN_RATIO)
  )

  for (const component of edgeComponents) {
    // 最大连通区域视为宠物主体，即使主体贴边也不能被清理。
    if (component.area >= largestArea || component.area > maxArea) continue
    // 低 alpha 贴边组件更可能是烟雾、蒸汽或柔光，不把它们当作序列图串格残片。
    if (component.minimumAlpha <= LOW_ALPHA_EFFECT_THRESHOLD) continue
    if (
      (component.touches.left && component.width > maxSpan) ||
      (component.touches.right && component.width > maxSpan) ||
      (component.touches.top && component.height > maxSpan) ||
      (component.touches.bottom && component.height > maxSpan)
    ) {
      continue
    }

    for (const pixel of component.pixels) {
      const offset = pixel * 4
      bitmap[offset] = 0
      bitmap[offset + 1] = 0
      bitmap[offset + 2] = 0
      bitmap[offset + 3] = 0
    }
  }

  return bitmap
}

export function findPetSpriteSubjectBounds(
  bitmap: Buffer,
  width: number,
  height: number
): PetSpriteBounds {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = bitmap[(y * width + x) * 4 + 3]
      if (alpha <= BOUND_ALPHA_THRESHOLD) continue
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }

  if (maxX < minX || maxY < minY) {
    throw new Error('Pet sprite does not contain any visible pixels.')
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1
  }
}

export function normalizePetSpriteBitmap(
  source: Buffer,
  width: number,
  height: number,
  options: { removeEdgeBleed?: boolean } = {}
): PetSpriteBitmapNormalizationResult {
  if (width <= 0 || height <= 0 || source.length !== width * height * 4) {
    throw new Error('Invalid BGRA bitmap dimensions for pet sprite normalization.')
  }

  // 动作序列图可能把相邻格的小片角色带进当前格；只在调用方明确开启时复制并清理，
  // 普通单帧导入继续沿用原始像素，避免误伤用户有意放置在边缘的装饰。
  const workingBitmap = options.removeEdgeBleed
    ? removeEdgeBleedFragments(Buffer.from(source), width, height)
    : source
  const subjectBounds = findPetSpriteSubjectBounds(workingBitmap, width, height)
  const outputWidth = subjectBounds.width
  const outputHeight = subjectBounds.height
  const output = Buffer.alloc(outputWidth * outputHeight * 4)

  // 此层只负责提取真实主体，目标尺寸与安全边距由持有图片编码能力的 IPC 层统一完成。
  for (let row = 0; row < subjectBounds.height; row += 1) {
    const sourceStart = ((subjectBounds.y + row) * width + subjectBounds.x) * 4
    const sourceEnd = sourceStart + subjectBounds.width * 4
    const outputStart = row * outputWidth * 4
    workingBitmap.copy(output, outputStart, sourceStart, sourceEnd)
  }

  return {
    bitmap: output,
    width: outputWidth,
    height: outputHeight,
    subjectBounds
  }
}
