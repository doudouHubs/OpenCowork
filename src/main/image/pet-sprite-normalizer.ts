import type { PetSpriteBounds } from '../../shared/pet-sprite-normalization'

export interface PetSpriteBitmapNormalizationResult {
  bitmap: Buffer
  width: number
  height: number
  subjectBounds: PetSpriteBounds
}

const VISIBLE_ALPHA_THRESHOLD = 8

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
      if (alpha <= VISIBLE_ALPHA_THRESHOLD) continue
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
  height: number
): PetSpriteBitmapNormalizationResult {
  if (width <= 0 || height <= 0 || source.length !== width * height * 4) {
    throw new Error('Invalid BGRA bitmap dimensions for pet sprite normalization.')
  }

  const subjectBounds = findPetSpriteSubjectBounds(source, width, height)
  const outputWidth = subjectBounds.width
  const outputHeight = subjectBounds.height
  const output = Buffer.alloc(outputWidth * outputHeight * 4)

  // 此层只负责提取真实主体，目标尺寸与安全边距由持有图片编码能力的 IPC 层统一完成。
  for (let row = 0; row < subjectBounds.height; row += 1) {
    const sourceStart = ((subjectBounds.y + row) * width + subjectBounds.x) * 4
    const sourceEnd = sourceStart + subjectBounds.width * 4
    const outputStart = row * outputWidth * 4
    source.copy(output, outputStart, sourceStart, sourceEnd)
  }

  return {
    bitmap: output,
    width: outputWidth,
    height: outputHeight,
    subjectBounds
  }
}
