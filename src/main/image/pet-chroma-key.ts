export interface PetChromaKeyStats {
  mode: 'already-transparent' | 'chroma-keyed'
  keyColor?: { red: number; green: number; blue: number }
  borderCoverage: number
  transparentRatio: number
  partialAlphaRatio: number
}

export interface PetChromaKeyResult {
  bitmap: Buffer
  stats: PetChromaKeyStats
}

const TRANSPARENT_ALPHA = 8
const EXISTING_ALPHA_RATIO = 0.01
const MIN_GREEN_BORDER_COVERAGE = 0.4
const MIN_TRANSPARENT_RATIO = 0.05
const MAX_TRANSPARENT_RATIO = 0.92
const GREEN_MIN = 70
const GREEN_DOMINANCE_MIN = 24
const KEY_DISTANCE_INNER = 42
const KEY_DISTANCE_OUTER = 138

interface RgbColor {
  red: number
  green: number
  blue: number
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)))
}

function smoothstep(value: number): number {
  const normalized = Math.max(0, Math.min(1, value))
  return normalized * normalized * (3 - 2 * normalized)
}

function readRgb(bitmap: Buffer, offset: number): RgbColor {
  return {
    blue: bitmap[offset],
    green: bitmap[offset + 1],
    red: bitmap[offset + 2]
  }
}

function isGreenScreenPixel(color: RgbColor): boolean {
  const competingChannel = Math.max(color.red, color.blue)
  return color.green >= GREEN_MIN && color.green - competingChannel >= GREEN_DOMINANCE_MIN
}

function colorDistance(left: RgbColor, right: RgbColor): number {
  const red = left.red - right.red
  const green = left.green - right.green
  const blue = left.blue - right.blue
  return Math.sqrt(red * red + green * green + blue * blue)
}

function collectBorderOffsets(width: number, height: number): number[] {
  const offsets: number[] = []
  for (let x = 0; x < width; x += 1) {
    offsets.push(x * 4)
    if (height > 1) offsets.push(((height - 1) * width + x) * 4)
  }
  for (let y = 1; y < height - 1; y += 1) {
    offsets.push(y * width * 4)
    if (width > 1) offsets.push((y * width + width - 1) * 4)
  }
  return offsets
}

function resolveGreenScreenKey(
  bitmap: Buffer,
  width: number,
  height: number
): { color: RgbColor; borderCoverage: number } {
  const borderOffsets = collectBorderOffsets(width, height)
  const candidates = borderOffsets
    .map((offset) => readRgb(bitmap, offset))
    .filter(isGreenScreenPixel)
  const borderCoverage = candidates.length / Math.max(1, borderOffsets.length)

  // 绿幕必须占据画布边缘的大部分区域，否则继续抠图很可能误伤主体。
  if (borderCoverage < MIN_GREEN_BORDER_COVERAGE) {
    throw new Error(
      `Generated image does not contain a reliable green-screen border (${Math.round(borderCoverage * 100)}%).`
    )
  }

  const buckets = new Map<string, RgbColor & { count: number }>()
  for (const color of candidates) {
    const key = `${Math.round(color.red / 24)}-${Math.round(color.green / 24)}-${Math.round(color.blue / 24)}`
    const bucket = buckets.get(key) ?? { red: 0, green: 0, blue: 0, count: 0 }
    bucket.red += color.red
    bucket.green += color.green
    bucket.blue += color.blue
    bucket.count += 1
    buckets.set(key, bucket)
  }

  const dominant = Array.from(buckets.values()).sort((a, b) => b.count - a.count)[0]
  if (!dominant) throw new Error('Unable to sample the generated green-screen color.')

  return {
    color: {
      red: Math.round(dominant.red / dominant.count),
      green: Math.round(dominant.green / dominant.count),
      blue: Math.round(dominant.blue / dominant.count)
    },
    borderCoverage
  }
}

function hasUsefulAlpha(bitmap: Buffer, pixelCount: number): boolean {
  let transparentPixels = 0
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    if (bitmap[pixel * 4 + 3] < 250) transparentPixels += 1
  }
  return transparentPixels / pixelCount >= EXISTING_ALPHA_RATIO
}

function isKeyCandidate(bitmap: Buffer, pixel: number, keyColor: RgbColor): boolean {
  const color = readRgb(bitmap, pixel * 4)
  return isGreenScreenPixel(color) && colorDistance(color, keyColor) <= KEY_DISTANCE_OUTER
}

function collectEdgeConnectedKeyPixels(
  bitmap: Buffer,
  width: number,
  height: number,
  keyColor: RgbColor
): Uint8Array {
  const pixelCount = width * height
  const connected = new Uint8Array(pixelCount)
  const queue = new Int32Array(pixelCount)
  let head = 0
  let tail = 0

  const enqueue = (pixel: number): void => {
    if (connected[pixel] || !isKeyCandidate(bitmap, pixel, keyColor)) return
    connected[pixel] = 1
    queue[tail] = pixel
    tail += 1
  }

  for (let x = 0; x < width; x += 1) {
    enqueue(x)
    enqueue((height - 1) * width + x)
  }
  for (let y = 1; y < height - 1; y += 1) {
    enqueue(y * width)
    enqueue(y * width + width - 1)
  }

  // 仅从画布边缘向内扩张，角色内部即使存在绿色也不会被全局颜色替换直接挖空。
  while (head < tail) {
    const pixel = queue[head]
    head += 1
    const x = pixel % width
    const y = Math.floor(pixel / width)
    if (x > 0) enqueue(pixel - 1)
    if (x + 1 < width) enqueue(pixel + 1)
    if (y > 0) enqueue(pixel - width)
    if (y + 1 < height) enqueue(pixel + width)
  }

  return connected
}

function recoverForegroundChannel(observed: number, background: number, alpha: number): number {
  if (alpha <= 0.08) return 0
  return clampByte((observed - (1 - alpha) * background) / alpha)
}

export function applyPetChromaKey(
  source: Buffer,
  width: number,
  height: number
): PetChromaKeyResult {
  if (width <= 0 || height <= 0 || source.length !== width * height * 4) {
    throw new Error('Invalid BGRA bitmap dimensions for pet chroma keying.')
  }

  const pixelCount = width * height
  if (hasUsefulAlpha(source, pixelCount)) {
    return {
      bitmap: Buffer.from(source),
      stats: {
        mode: 'already-transparent',
        borderCoverage: 0,
        transparentRatio: 0,
        partialAlphaRatio: 0
      }
    }
  }

  const { color: keyColor, borderCoverage } = resolveGreenScreenKey(source, width, height)
  const connected = collectEdgeConnectedKeyPixels(source, width, height, keyColor)
  const output = Buffer.from(source)
  let transparentPixels = 0
  let partialAlphaPixels = 0

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    if (!connected[pixel]) continue
    const offset = pixel * 4
    const observed = readRgb(source, offset)
    const distance = colorDistance(observed, keyColor)
    const alpha = smoothstep(
      (distance - KEY_DISTANCE_INNER) / (KEY_DISTANCE_OUTER - KEY_DISTANCE_INNER)
    )

    output[offset + 3] = clampByte(alpha * 255)
    if (output[offset + 3] <= TRANSPARENT_ALPHA) {
      output[offset] = 0
      output[offset + 1] = 0
      output[offset + 2] = 0
      transparentPixels += 1
      continue
    }

    if (output[offset + 3] < 250) {
      // 从混合色中反推前景色，避免浅色毛发边缘残留绿色溢色。
      output[offset] = recoverForegroundChannel(observed.blue, keyColor.blue, alpha)
      output[offset + 1] = recoverForegroundChannel(observed.green, keyColor.green, alpha)
      output[offset + 2] = recoverForegroundChannel(observed.red, keyColor.red, alpha)
      partialAlphaPixels += 1
    }
  }

  const transparentRatio = transparentPixels / pixelCount
  if (transparentRatio < MIN_TRANSPARENT_RATIO || transparentRatio > MAX_TRANSPARENT_RATIO) {
    throw new Error(
      `Green-screen removal produced an unsafe transparent area (${Math.round(transparentRatio * 100)}%).`
    )
  }

  return {
    bitmap: output,
    stats: {
      mode: 'chroma-keyed',
      keyColor,
      borderCoverage,
      transparentRatio,
      partialAlphaRatio: partialAlphaPixels / pixelCount
    }
  }
}
