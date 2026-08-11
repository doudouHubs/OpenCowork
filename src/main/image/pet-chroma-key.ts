export interface PetChromaKeyColor {
  red: number
  green: number
  blue: number
}

export interface PetChromaKeyStats {
  mode: 'already-transparent' | 'chroma-keyed'
  keyColor?: PetChromaKeyColor
  keyColorSource?: 'expected' | 'border-sampled'
  borderCoverage: number
  transparentRatio: number
  partialAlphaRatio: number
}

export interface PetChromaKeyResult {
  bitmap: Buffer
  stats: PetChromaKeyStats
}

export interface PetChromaKeyOptions {
  expectedKeyColor?: PetChromaKeyColor
}

const TRANSPARENT_ALPHA = 8
const EXISTING_ALPHA_RATIO = 0.01
const MIN_BORDER_COVERAGE = 0.4
const MIN_TRANSPARENT_RATIO = 0.05
const MAX_TRANSPARENT_RATIO = 0.92
const MIN_CHROMA_SATURATION = 64
const MIN_KEY_EVIDENCE_RATIO = 0.001
const KEY_CHANNEL_DISTANCE_INNER = 32
const KEY_CHANNEL_DISTANCE_OUTER = 128

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)))
}

function smoothstep(value: number): number {
  const normalized = Math.max(0, Math.min(1, value))
  return normalized * normalized * (3 - 2 * normalized)
}

function readRgb(bitmap: Buffer, offset: number): PetChromaKeyColor {
  return {
    blue: bitmap[offset],
    green: bitmap[offset + 1],
    red: bitmap[offset + 2]
  }
}

function readAlpha(bitmap: Buffer, offset: number): number {
  return bitmap[offset + 3]
}

function maxChannelDistance(left: PetChromaKeyColor, right: PetChromaKeyColor): number {
  return Math.max(
    Math.abs(left.red - right.red),
    Math.abs(left.green - right.green),
    Math.abs(left.blue - right.blue)
  )
}

function isSaturatedColor(color: PetChromaKeyColor): boolean {
  const maximum = Math.max(color.red, color.green, color.blue)
  const minimum = Math.min(color.red, color.green, color.blue)
  return maximum - minimum >= MIN_CHROMA_SATURATION
}

function isKeyMatch(color: PetChromaKeyColor, keyColor: PetChromaKeyColor): boolean {
  return maxChannelDistance(color, keyColor) <= KEY_CHANNEL_DISTANCE_OUTER
}

function calculateChromaAlpha(color: PetChromaKeyColor, keyColor: PetChromaKeyColor): number {
  // 每个颜色通道独立判断，使用最远通道作为前景证据，避免欧氏距离把单通道色差平均掉。
  const channelDistances = [
    Math.abs(color.red - keyColor.red),
    Math.abs(color.green - keyColor.green),
    Math.abs(color.blue - keyColor.blue)
  ]
  return Math.max(
    ...channelDistances.map((distance) =>
      smoothstep(
        (distance - KEY_CHANNEL_DISTANCE_INNER) /
          (KEY_CHANNEL_DISTANCE_OUTER - KEY_CHANNEL_DISTANCE_INNER)
      )
    )
  )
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

function calculateTransparentRatio(bitmap: Buffer, pixelCount: number): number {
  let transparentPixels = 0
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    if (readAlpha(bitmap, pixel * 4) <= TRANSPARENT_ALPHA) transparentPixels += 1
  }
  return transparentPixels / Math.max(1, pixelCount)
}

function calculatePartialAlphaRatio(bitmap: Buffer, pixelCount: number): number {
  let partialPixels = 0
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const alpha = readAlpha(bitmap, pixel * 4)
    if (alpha > TRANSPARENT_ALPHA && alpha < 250) partialPixels += 1
  }
  return partialPixels / Math.max(1, pixelCount)
}

function hasUsefulAlpha(bitmap: Buffer, pixelCount: number): boolean {
  return calculateTransparentRatio(bitmap, pixelCount) >= EXISTING_ALPHA_RATIO
}

function sampleBorderKeyColor(
  bitmap: Buffer,
  width: number,
  height: number
): { color: PetChromaKeyColor; borderCoverage: number } | null {
  const borderOffsets = collectBorderOffsets(width, height)
  const candidates = borderOffsets.filter((offset) => {
    const alpha = readAlpha(bitmap, offset)
    return alpha >= 128 && isSaturatedColor(readRgb(bitmap, offset))
  })
  const borderCoverage = candidates.length / Math.max(1, borderOffsets.length)
  if (borderCoverage < MIN_BORDER_COVERAGE) return null

  const buckets = new Map<string, PetChromaKeyColor & { count: number }>()
  for (const offset of candidates) {
    const color = readRgb(bitmap, offset)
    const key = `${Math.floor(color.red / 24)}-${Math.floor(color.green / 24)}-${Math.floor(color.blue / 24)}`
    const bucket = buckets.get(key) ?? { red: 0, green: 0, blue: 0, count: 0 }
    bucket.red += color.red
    bucket.green += color.green
    bucket.blue += color.blue
    bucket.count += 1
    buckets.set(key, bucket)
  }

  const dominant = Array.from(buckets.values()).sort((left, right) => right.count - left.count)[0]
  if (!dominant) return null

  return {
    color: {
      red: Math.round(dominant.red / dominant.count),
      green: Math.round(dominant.green / dominant.count),
      blue: Math.round(dominant.blue / dominant.count)
    },
    borderCoverage
  }
}

function countKeyEvidence(bitmap: Buffer, pixelCount: number, keyColor: PetChromaKeyColor): number {
  let matches = 0
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = pixel * 4
    if (
      readAlpha(bitmap, offset) > TRANSPARENT_ALPHA &&
      isKeyMatch(readRgb(bitmap, offset), keyColor)
    ) {
      matches += 1
    }
  }
  return matches / Math.max(1, pixelCount)
}

function resolveKeyColor(
  bitmap: Buffer,
  width: number,
  height: number,
  expectedKeyColor: PetChromaKeyColor | undefined
): {
  color: PetChromaKeyColor
  borderCoverage: number
  source: 'expected' | 'border-sampled'
} | null {
  const borderOffsets = collectBorderOffsets(width, height)
  let expectedCandidate:
    { color: PetChromaKeyColor; borderCoverage: number; source: 'expected' } | undefined
  if (expectedKeyColor) {
    const matchingBorderPixels = borderOffsets.filter((offset) => {
      return (
        readAlpha(bitmap, offset) >= 128 && isKeyMatch(readRgb(bitmap, offset), expectedKeyColor)
      )
    }).length
    const borderCoverage = matchingBorderPixels / Math.max(1, borderOffsets.length)
    // 即使 PNG 边缘已经透明，只要内部仍有足够的期望幕布色，也必须继续全图处理。
    if (countKeyEvidence(bitmap, width * height, expectedKeyColor) >= MIN_KEY_EVIDENCE_RATIO) {
      expectedCandidate = { color: expectedKeyColor, borderCoverage, source: 'expected' }
    }
  }

  const sampled = sampleBorderKeyColor(bitmap, width, height)
  if (expectedCandidate && expectedCandidate.borderCoverage >= MIN_BORDER_COVERAGE) {
    return expectedCandidate
  }
  if (sampled) {
    return {
      color: sampled.color,
      borderCoverage: sampled.borderCoverage,
      source: 'border-sampled'
    }
  }
  return expectedCandidate ?? null
}

function recoverForegroundChannel(
  observed: number,
  background: number,
  chromaAlpha: number
): number {
  if (chromaAlpha <= 0.08) return observed
  return clampByte((observed - (1 - chromaAlpha) * background) / chromaAlpha)
}

function buildTransparentStats(bitmap: Buffer, pixelCount: number): PetChromaKeyStats {
  return {
    mode: 'already-transparent',
    borderCoverage: 0,
    transparentRatio: calculateTransparentRatio(bitmap, pixelCount),
    partialAlphaRatio: calculatePartialAlphaRatio(bitmap, pixelCount)
  }
}

export function applyPetChromaKey(
  source: Buffer,
  width: number,
  height: number,
  options: PetChromaKeyOptions = {}
): PetChromaKeyResult {
  if (width <= 0 || height <= 0 || source.length !== width * height * 4) {
    throw new Error('Invalid BGRA bitmap dimensions for pet chroma keying.')
  }

  const pixelCount = width * height
  const sourceHasAlpha = hasUsefulAlpha(source, pixelCount)
  const resolved = resolveKeyColor(source, width, height, options.expectedKeyColor)
  if (!resolved) {
    if (sourceHasAlpha) {
      return { bitmap: Buffer.from(source), stats: buildTransparentStats(source, pixelCount) }
    }
    throw new Error(
      'Generated image does not contain a reliable chroma-key border or transparent background.'
    )
  }

  const output = Buffer.from(source)
  let removedPixels = 0
  let partialAlphaPixels = 0

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = pixel * 4
    const sourceAlpha = readAlpha(source, offset)
    if (sourceAlpha <= TRANSPARENT_ALPHA) continue

    const observed = readRgb(source, offset)
    const chromaAlpha = calculateChromaAlpha(observed, resolved.color)
    if (chromaAlpha >= 1) continue

    // 原始 alpha 表示烟雾、蒸汽等透明效果；色键只允许进一步减少它，不能覆盖它。
    const outputAlpha = clampByte(sourceAlpha * chromaAlpha)
    output[offset + 3] = outputAlpha
    if (outputAlpha <= TRANSPARENT_ALPHA) {
      output[offset] = 0
      output[offset + 1] = 0
      output[offset + 2] = 0
      removedPixels += 1
      continue
    }

    // 只对色键边缘做逐通道反混合，避免纯透明烟雾被强制恢复成异常亮色。
    output[offset] = recoverForegroundChannel(observed.blue, resolved.color.blue, chromaAlpha)
    output[offset + 1] = recoverForegroundChannel(observed.green, resolved.color.green, chromaAlpha)
    output[offset + 2] = recoverForegroundChannel(observed.red, resolved.color.red, chromaAlpha)
    if (outputAlpha < 250) partialAlphaPixels += 1
  }

  const removedRatio = removedPixels / Math.max(1, pixelCount)
  const transparentRatio = calculateTransparentRatio(output, pixelCount)
  if (
    removedRatio > MAX_TRANSPARENT_RATIO ||
    (!sourceHasAlpha && transparentRatio < MIN_TRANSPARENT_RATIO)
  ) {
    throw new Error(
      `Chroma-key removal produced an unsafe transparent area (${Math.round(transparentRatio * 100)}%).`
    )
  }

  return {
    bitmap: output,
    stats: {
      mode: 'chroma-keyed',
      keyColor: resolved.color,
      keyColorSource: resolved.source,
      borderCoverage: resolved.borderCoverage,
      transparentRatio,
      partialAlphaRatio: partialAlphaPixels / Math.max(1, pixelCount)
    }
  }
}
