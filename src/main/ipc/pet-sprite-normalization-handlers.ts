import { nativeImage } from 'electron'
import { randomUUID } from 'crypto'
import { readFile, rename, rm, writeFile } from 'fs/promises'
import { basename, dirname, extname, join, resolve } from 'path'
import {
  PET_SPRITE_TARGET_HEIGHT,
  type PetSpriteNormalizationArgs,
  type PetSpriteNormalizationFileResult,
  type PetSpriteNormalizationResponse,
  type PetSpriteNormalizationTarget
} from '../../shared/pet-sprite-normalization'
import { PET_ATLAS_MAX_TEXTURE_SIZE } from '../../shared/pet-atlas'
import { normalizePetSpriteBitmap } from '../image/pet-sprite-normalizer'
import { registerMessagePackHandler } from './messagepack-handler'

interface PreparedSprite {
  path: string
  png: Buffer
  result: Omit<PetSpriteNormalizationFileResult, 'data'>
}

const MAX_BATCH_SIZE = 64
const MAX_OUTPUT_WIDTH = 4096
const VERTICAL_MARGIN = 3
const HORIZONTAL_MARGIN_RATIO = 0.01
const TARGET_SUBJECT_HEIGHT = PET_SPRITE_TARGET_HEIGHT - VERTICAL_MARGIN * 2
const inFlightBatches = new Map<string, Promise<PetSpriteNormalizationResponse>>()

function normalizePaths(paths: unknown): string[] {
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > MAX_BATCH_SIZE) {
    throw new Error(`Pet sprite normalization requires 1-${MAX_BATCH_SIZE} PNG paths.`)
  }

  const normalized = paths.map((filePath) => {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      throw new Error('Pet sprite normalization received an invalid path.')
    }
    const resolved = resolve(filePath)
    if (extname(resolved).toLowerCase() !== '.png') {
      throw new Error(`Pet sprite normalization only accepts PNG files: ${resolved}`)
    }
    return resolved
  })
  // targets 与 paths 按索引绑定；静默去重会把后续目标几何错配到另一张图，直接拒绝更安全。
  if (new Set(normalized).size !== normalized.length) {
    throw new Error('Pet sprite normalization does not accept duplicate paths in one batch.')
  }
  return normalized
}

function normalizeTarget(value: unknown, index: number): PetSpriteNormalizationTarget | null {
  if (value == null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Pet sprite normalization target ${index} must be an object.`)
  }
  const target = value as Record<string, unknown>
  const bounds = target.subjectBounds as Record<string, unknown> | undefined
  const values = [target.width, target.height, bounds?.x, bounds?.y, bounds?.width, bounds?.height]
  if (!values.every((entry) => Number.isInteger(entry))) {
    throw new Error(`Pet sprite normalization target ${index} requires integer geometry.`)
  }
  const width = Number(target.width)
  const height = Number(target.height)
  const subjectBounds = {
    x: Number(bounds?.x),
    y: Number(bounds?.y),
    width: Number(bounds?.width),
    height: Number(bounds?.height)
  }
  if (
    width < 1 ||
    height < 1 ||
    width > PET_ATLAS_MAX_TEXTURE_SIZE ||
    height > PET_ATLAS_MAX_TEXTURE_SIZE ||
    subjectBounds.x < 0 ||
    subjectBounds.y < 0 ||
    subjectBounds.width < 1 ||
    subjectBounds.height < 1 ||
    subjectBounds.x + subjectBounds.width > width ||
    subjectBounds.y + subjectBounds.height > height
  ) {
    throw new Error(`Pet sprite normalization target ${index} is out of bounds.`)
  }
  return { width, height, subjectBounds }
}

function normalizeTargets(value: unknown, count: number): Array<PetSpriteNormalizationTarget | null> {
  if (value === undefined) return Array.from({ length: count }, () => null)
  if (!Array.isArray(value) || value.length !== count) {
    throw new Error('Pet sprite normalization targets must match the path count.')
  }
  return value.map(normalizeTarget)
}

async function prepareSprite(
  path: string,
  target: PetSpriteNormalizationTarget | null,
  removeEdgeBleed: boolean
): Promise<PreparedSprite> {
  const source = await readFile(path)
  const image = nativeImage.createFromBuffer(source)
  if (image.isEmpty()) throw new Error(`Failed to decode pet sprite: ${path}`)

  const { width, height } = image.getSize()
  const sourceBitmap = image.toBitmap()
  const normalized = normalizePetSpriteBitmap(sourceBitmap, width, height, { removeEdgeBleed })
  const croppedImage = nativeImage.createFromBitmap(normalized.bitmap, {
    width: normalized.width,
    height: normalized.height,
    scaleFactor: 1
  })
  if (croppedImage.isEmpty()) throw new Error(`Failed to crop pet sprite: ${path}`)

  const targetSubjectWidth = target?.subjectBounds.width
  const targetSubjectHeight = target?.subjectBounds.height ?? TARGET_SUBJECT_HEIGHT
  const scale = target
    ? Math.min(targetSubjectWidth! / normalized.width, targetSubjectHeight / normalized.height)
    : TARGET_SUBJECT_HEIGHT / normalized.height
  const resizedWidth = Math.max(1, Math.round(normalized.width * scale))
  const resizedHeight = Math.max(1, Math.round(normalized.height * scale))
  const resizedImage =
    normalized.width === resizedWidth && normalized.height === resizedHeight
      ? croppedImage
      : croppedImage.resize({ width: resizedWidth, height: resizedHeight, quality: 'best' })
  const resizedSize = resizedImage.getSize()
  if (
    resizedImage.isEmpty() ||
    resizedSize.width !== resizedWidth ||
    resizedSize.height !== resizedHeight
  ) {
    throw new Error(`Failed to resize normalized pet sprite: ${path}`)
  }
  const horizontalMargin = target
    ? 0
    : Math.max(1, Math.round(resizedSize.width * HORIZONTAL_MARGIN_RATIO))
  const outputWidth = target?.width ?? resizedSize.width + horizontalMargin * 2
  const outputHeight = target?.height ?? PET_SPRITE_TARGET_HEIGHT
  if (outputWidth > (target ? PET_ATLAS_MAX_TEXTURE_SIZE : MAX_OUTPUT_WIDTH)) {
    throw new Error(`Normalized pet sprite is unreasonably wide: ${path}`)
  }
  const outputBitmap = Buffer.alloc(outputWidth * outputHeight * 4)
  const resizedBitmap = resizedImage.toBitmap()
  // 目标几何以主体框的底部中心为锚点，既保留原动作的落脚位置，也避免宽高比变化造成拉伸。
  const outputX = target
    ? target.subjectBounds.x + Math.round((target.subjectBounds.width - resizedSize.width) / 2)
    : horizontalMargin
  const outputY = target
    ? target.subjectBounds.y + target.subjectBounds.height - resizedSize.height
    : VERTICAL_MARGIN
  for (let row = 0; row < resizedSize.height; row += 1) {
    const sourceStart = row * resizedSize.width * 4
    const sourceEnd = sourceStart + resizedSize.width * 4
    const outputStart = ((outputY + row) * outputWidth + outputX) * 4
    resizedBitmap.copy(outputBitmap, outputStart, sourceStart, sourceEnd)
  }

  const outputImage = nativeImage.createFromBitmap(outputBitmap, {
    width: outputWidth,
    height: outputHeight,
    scaleFactor: 1
  })
  if (outputImage.isEmpty()) throw new Error(`Failed to encode normalized pet sprite: ${path}`)
  const changed =
    width !== outputWidth ||
    height !== outputHeight ||
    !outputBitmap.equals(sourceBitmap)

  return {
    path,
    png: changed ? outputImage.toPNG() : source,
    result: {
      path,
      originalWidth: width,
      originalHeight: height,
      subjectBounds: {
        x: outputX,
        y: outputY,
        width: resizedSize.width,
        height: resizedSize.height
      },
      outputWidth,
      outputHeight,
      changed
    }
  }
}

async function replaceFileAtomically(path: string, data: Buffer): Promise<void> {
  const temporaryPath = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`)
  try {
    await writeFile(temporaryPath, data)
    await rename(temporaryPath, path)
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => undefined)
  }
}

async function normalizeSpriteBatch(
  paths: string[],
  includeData: boolean,
  targets: Array<PetSpriteNormalizationTarget | null>,
  removeEdgeBleed: boolean
): Promise<PetSpriteNormalizationResponse> {
  try {
    // 先完整解码整批素材再写入；逐张处理避免 12 张大图同时展开造成 Main 进程内存尖峰。
    const prepared: PreparedSprite[] = []
    for (let index = 0; index < paths.length; index += 1) {
      prepared.push(await prepareSprite(paths[index], targets[index], removeEdgeBleed))
    }
    const files: PetSpriteNormalizationFileResult[] = []

    for (const sprite of prepared) {
      if (sprite.result.changed) await replaceFileAtomically(sprite.path, sprite.png)
      files.push({
        ...sprite.result,
        ...(includeData ? { data: sprite.png.toString('base64') } : {})
      })
    }

    return { files }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

async function handlePetSpriteNormalization(
  args: PetSpriteNormalizationArgs
): Promise<PetSpriteNormalizationResponse> {
  try {
    const paths = normalizePaths(args?.paths)
    const includeData = args?.includeData === true
    const targets = normalizeTargets(args?.targets, paths.length)
    if (args?.removeEdgeBleed !== undefined && typeof args.removeEdgeBleed !== 'boolean') {
      throw new Error('Pet sprite normalization removeEdgeBleed must be a boolean.')
    }
    const removeEdgeBleed = args?.removeEdgeBleed === true
    const key = `${includeData ? 'data' : 'paths'}:${JSON.stringify({
      paths,
      targets,
      removeEdgeBleed
    })}`
    const existing = inFlightBatches.get(key)
    if (existing) return existing

    const batch = normalizeSpriteBatch(paths, includeData, targets, removeEdgeBleed)
    inFlightBatches.set(key, batch)
    try {
      return await batch
    } finally {
      if (inFlightBatches.get(key) === batch) inFlightBatches.delete(key)
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

export function registerPetSpriteNormalizationHandlers(): void {
  registerMessagePackHandler<PetSpriteNormalizationArgs, PetSpriteNormalizationResponse>(
    'image:pet-sprite-normalize',
    handlePetSpriteNormalization
  )
}
