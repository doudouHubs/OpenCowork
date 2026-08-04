import { nativeImage } from 'electron'
import { randomUUID } from 'crypto'
import { readFile, rename, rm, writeFile } from 'fs/promises'
import { basename, dirname, extname, join, resolve } from 'path'
import {
  PET_SPRITE_TARGET_HEIGHT,
  type PetSpriteNormalizationArgs,
  type PetSpriteNormalizationFileResult,
  type PetSpriteNormalizationResponse
} from '../../shared/pet-sprite-normalization'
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

  const normalized = Array.from(
    new Set(
      paths.map((filePath) => {
        if (typeof filePath !== 'string' || !filePath.trim()) {
          throw new Error('Pet sprite normalization received an invalid path.')
        }
        const resolved = resolve(filePath)
        if (extname(resolved).toLowerCase() !== '.png') {
          throw new Error(`Pet sprite normalization only accepts PNG files: ${resolved}`)
        }
        return resolved
      })
    )
  )

  return normalized
}

async function prepareSprite(path: string): Promise<PreparedSprite> {
  const source = await readFile(path)
  const image = nativeImage.createFromBuffer(source)
  if (image.isEmpty()) throw new Error(`Failed to decode pet sprite: ${path}`)

  const { width, height } = image.getSize()
  const sourceBitmap = image.toBitmap()
  const normalized = normalizePetSpriteBitmap(sourceBitmap, width, height)
  const croppedImage = nativeImage.createFromBitmap(normalized.bitmap, {
    width: normalized.width,
    height: normalized.height,
    scaleFactor: 1
  })
  if (croppedImage.isEmpty()) throw new Error(`Failed to crop pet sprite: ${path}`)

  const resizedImage =
    normalized.height === TARGET_SUBJECT_HEIGHT
      ? croppedImage
      : croppedImage.resize({ height: TARGET_SUBJECT_HEIGHT, quality: 'best' })
  const resizedSize = resizedImage.getSize()
  if (resizedImage.isEmpty() || resizedSize.height !== TARGET_SUBJECT_HEIGHT) {
    throw new Error(`Failed to resize normalized pet sprite: ${path}`)
  }
  const horizontalMargin = Math.max(1, Math.round(resizedSize.width * HORIZONTAL_MARGIN_RATIO))
  const outputWidth = resizedSize.width + horizontalMargin * 2
  if (outputWidth > MAX_OUTPUT_WIDTH) {
    throw new Error(`Normalized pet sprite is unreasonably wide: ${path}`)
  }
  const outputBitmap = Buffer.alloc(outputWidth * PET_SPRITE_TARGET_HEIGHT * 4)
  const resizedBitmap = resizedImage.toBitmap()
  for (let row = 0; row < resizedSize.height; row += 1) {
    const sourceStart = row * resizedSize.width * 4
    const sourceEnd = sourceStart + resizedSize.width * 4
    const outputStart = ((VERTICAL_MARGIN + row) * outputWidth + horizontalMargin) * 4
    resizedBitmap.copy(outputBitmap, outputStart, sourceStart, sourceEnd)
  }

  const outputImage = nativeImage.createFromBitmap(outputBitmap, {
    width: outputWidth,
    height: PET_SPRITE_TARGET_HEIGHT,
    scaleFactor: 1
  })
  if (outputImage.isEmpty()) throw new Error(`Failed to encode normalized pet sprite: ${path}`)
  const changed =
    width !== outputWidth ||
    height !== PET_SPRITE_TARGET_HEIGHT ||
    !outputBitmap.equals(sourceBitmap)

  return {
    path,
    png: changed ? outputImage.toPNG() : source,
    result: {
      path,
      originalWidth: width,
      originalHeight: height,
      subjectBounds: normalized.subjectBounds,
      outputWidth,
      outputHeight: PET_SPRITE_TARGET_HEIGHT,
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
  includeData: boolean
): Promise<PetSpriteNormalizationResponse> {
  try {
    // 先完整解码整批素材再写入；逐张处理避免 12 张大图同时展开造成 Main 进程内存尖峰。
    const prepared: PreparedSprite[] = []
    for (const path of paths) prepared.push(await prepareSprite(path))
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
    const key = `${includeData ? 'data' : 'paths'}:${[...paths].sort().join('\n')}`
    const existing = inFlightBatches.get(key)
    if (existing) return existing

    const batch = normalizeSpriteBatch(paths, includeData)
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
