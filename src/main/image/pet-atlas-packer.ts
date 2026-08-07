import { randomUUID } from 'crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'fs/promises'
import { basename, dirname, extname, join, resolve } from 'path'
import { nativeImage } from 'electron'
import {
  PET_ATLAS_ALTERNATE_IMAGE_NAME,
  PET_ATLAS_DEFAULT_FRAME_DURATION_MS,
  PET_ATLAS_MAX_ACTION_LABEL_LENGTH,
  PET_ATLAS_MAX_ACTIONS,
  PET_ATLAS_IMAGE_NAME,
  PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH,
  PET_ATLAS_MAX_FRAMES_PER_ACTION,
  PET_ATLAS_MAX_TEXTURE_SIZE,
  PET_ATLAS_PREFERRED_TEXTURE_SIZE,
  PET_ATLAS_VERSION,
  getPetAtlasActionKeys,
  isValidPetActionId,
  parsePetAtlasBehaviorMap,
  parsePetAtlasDocument,
  type PetAtlasDocument,
  type PetAtlasBehaviorMap,
  type PetAtlasImageName,
  type PetAtlasAnimation,
  type PetAtlasPackAnimation,
  type PetAtlasPackArgs,
  type PetAtlasPackMetadata,
  type PetAtlasSourceAtlas,
  type PetAtlasSourceFrame,
  type PetActionId
} from '../../shared/pet-atlas'
import { findPetSpriteSubjectBounds } from './pet-sprite-normalizer'

interface DecodedFrame {
  id: string
  pose: PetActionId
  index: number
  bitmap: Buffer
  width: number
  height: number
  durationMs: number
  subjectBounds: ReturnType<typeof findPetSpriteSubjectBounds>
}

interface DecodedSourceAtlas {
  bitmap: Buffer
  width: number
  height: number
  manifest: PetAtlasDocument
}

interface PackedFrame extends DecodedFrame {
  x: number
  y: number
}

interface AtlasLayout {
  width: number
  height: number
  frames: PackedFrame[]
}

const FRAME_PADDING = 2

function asOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function normalizeMetadata(value: unknown): PetAtlasPackMetadata {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Pet atlas metadata must be an object.')
  }
  const metadata = value as Record<string, unknown>
  const name = asOptionalString(metadata.name)?.trim()
  if (!name) throw new Error('Pet atlas metadata requires a non-empty name.')
  return {
    name,
    ...(asOptionalString(metadata.subject) !== undefined
      ? { subject: asOptionalString(metadata.subject) }
      : {}),
    ...(asOptionalString(metadata.modelId) !== undefined
      ? { modelId: asOptionalString(metadata.modelId) }
      : {}),
    ...(typeof metadata.createdAt === 'number' ? { createdAt: metadata.createdAt } : {}),
    ...(typeof metadata.updatedAt === 'number' ? { updatedAt: metadata.updatedAt } : {}),
    ...(typeof metadata.builtin === 'boolean' ? { builtin: metadata.builtin } : {}),
    ...(typeof metadata.assetVersion === 'number' ? { assetVersion: metadata.assetVersion } : {}),
    ...(typeof metadata.spriteNormalizationVersion === 'number'
      ? { spriteNormalizationVersion: metadata.spriteNormalizationVersion }
      : {})
  }
}

function normalizeSourceAnimations(
  value: unknown
): Partial<Record<PetActionId, PetAtlasPackAnimation>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Pet atlas animations must be an object.')
  }
  const input = value as Record<string, unknown>
  const actionIds = Object.keys(input)
  if (actionIds.length > PET_ATLAS_MAX_ACTIONS) {
    throw new Error(`Pet atlas animations must contain at most ${PET_ATLAS_MAX_ACTIONS} actions.`)
  }
  for (const actionId of actionIds) {
    if (!isValidPetActionId(actionId)) {
      throw new Error(`Invalid pet atlas action ID: ${actionId}`)
    }
  }
  const animations: Partial<Record<PetActionId, PetAtlasPackAnimation>> = {}
  for (const pose of getPetAtlasActionKeys(input)) {
    const rawAnimation = input[pose]
    if (rawAnimation === undefined) continue
    if (!rawAnimation || typeof rawAnimation !== 'object' || Array.isArray(rawAnimation)) {
      throw new Error(`Pet atlas ${pose} animation must be an object.`)
    }
    const animation = rawAnimation as Record<string, unknown>
    if (typeof animation.loop !== 'boolean') {
      throw new Error(`Pet atlas ${pose} animation requires a loop flag.`)
    }
    if (
      animation.label !== undefined &&
      (typeof animation.label !== 'string' ||
        animation.label.trim().length > PET_ATLAS_MAX_ACTION_LABEL_LENGTH)
    ) {
      throw new Error(
        `Pet atlas ${pose} animation label must contain at most ${PET_ATLAS_MAX_ACTION_LABEL_LENGTH} characters.`
      )
    }
    const label = typeof animation.label === 'string' ? animation.label.trim() : ''
    if (
      animation.description !== undefined &&
      (typeof animation.description !== 'string' ||
        animation.description.length > PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH)
    ) {
      throw new Error(
        `Pet atlas ${pose} animation description must contain at most ${PET_ATLAS_MAX_ACTION_DESCRIPTION_LENGTH} characters.`
      )
    }
    const description =
      typeof animation.description === 'string' ? animation.description.trim() : ''
    const rawFrames = animation.frames
    if (
      !Array.isArray(rawFrames) ||
      rawFrames.length < 1 ||
      rawFrames.length > PET_ATLAS_MAX_FRAMES_PER_ACTION
    ) {
      throw new Error(
        `Pet atlas ${pose} animation requires 1-${PET_ATLAS_MAX_FRAMES_PER_ACTION} frames.`
      )
    }
    const frames = rawFrames.map((rawFrame, index): PetAtlasSourceFrame => {
      if (!rawFrame || typeof rawFrame !== 'object' || Array.isArray(rawFrame)) {
        throw new Error(`Pet atlas ${pose} frame ${index} must be an object.`)
      }
      const frame = rawFrame as Record<string, unknown>
      const durationMs =
        frame.durationMs === undefined
          ? PET_ATLAS_DEFAULT_FRAME_DURATION_MS
          : Number(frame.durationMs)
      if (!Number.isInteger(durationMs) || durationMs < 16 || durationMs > 60_000) {
        throw new Error(`Pet atlas ${pose} frame ${index} has an invalid duration.`)
      }
      if (frame.kind === 'file') {
        if (typeof frame.path !== 'string' || !frame.path.trim()) {
          throw new Error(`Pet atlas ${pose} frame ${index} requires a PNG path.`)
        }
        const path = resolve(frame.path)
        if (extname(path).toLowerCase() !== '.png') {
          throw new Error(`Pet atlas only accepts PNG frames: ${path}`)
        }
        return { kind: 'file', path, durationMs }
      }
      if (frame.kind === 'atlas') {
        if (typeof frame.pose !== 'string' || !isValidPetActionId(frame.pose)) {
          throw new Error(`Pet atlas ${pose} frame ${index} has an invalid source action.`)
        }
        if (!Number.isInteger(frame.frameIndex) || Number(frame.frameIndex) < 0) {
          throw new Error(`Pet atlas ${pose} frame ${index} has an invalid source index.`)
        }
        return {
          kind: 'atlas',
          pose: frame.pose,
          frameIndex: Number(frame.frameIndex),
          durationMs
        }
      }
      throw new Error(`Pet atlas ${pose} frame ${index} has an invalid source kind.`)
    })
    animations[pose] = {
      loop: animation.loop,
      ...(label ? { label } : {}),
      ...(description ? { description } : {}),
      frames
    }
  }
  if (!animations.idle) throw new Error('Pet atlas requires an idle animation.')
  return animations
}

function normalizeSourceBehaviors(value: unknown): PetAtlasBehaviorMap | undefined {
  if (value === undefined) return undefined
  return parsePetAtlasBehaviorMap(value)
}

function decodeBase64Png(data: string): Buffer {
  const commaIndex = data.indexOf(',')
  const payload = data.startsWith('data:') && commaIndex >= 0 ? data.slice(commaIndex + 1) : data
  if (!payload.trim()) throw new Error('Pet source atlas base64 data is empty.')
  return Buffer.from(payload, 'base64')
}

async function decodeSourceAtlas(
  source: PetAtlasSourceAtlas | undefined
): Promise<DecodedSourceAtlas | null> {
  if (!source) return null
  const manifest = parsePetAtlasDocument(source.manifest)
  let png: Buffer
  if (source.kind === 'file') {
    const path = resolve(source.path)
    if (extname(path).toLowerCase() !== '.png') {
      throw new Error(`Pet source atlas must be a PNG file: ${path}`)
    }
    png = await readFile(path)
  } else if (source.kind === 'base64') {
    png = decodeBase64Png(source.data)
  } else {
    throw new Error('Pet source atlas has an invalid source kind.')
  }
  const image = nativeImage.createFromBuffer(png)
  if (image.isEmpty()) throw new Error('Failed to decode the source pet atlas.')
  const { width, height } = image.getSize()
  if (width !== manifest.atlas.width || height !== manifest.atlas.height) {
    throw new Error('Pet source atlas dimensions do not match its manifest.')
  }
  return { bitmap: image.toBitmap(), width, height, manifest }
}

function extractAtlasFrameBitmap(
  atlas: DecodedSourceAtlas,
  source: Extract<PetAtlasSourceFrame, { kind: 'atlas' }>
): { bitmap: Buffer; width: number; height: number; subjectBounds: DecodedFrame['subjectBounds'] } {
  const animation = atlas.manifest.animations[source.pose]
  const frame = animation?.frames[source.frameIndex]
  if (!frame) {
    throw new Error(`Pet source atlas frame does not exist: ${source.pose}[${source.frameIndex}]`)
  }
  const bitmap = Buffer.alloc(frame.width * frame.height * 4)
  for (let row = 0; row < frame.height; row += 1) {
    const sourceStart = ((frame.y + row) * atlas.width + frame.x) * 4
    const sourceEnd = sourceStart + frame.width * 4
    atlas.bitmap.copy(bitmap, row * frame.width * 4, sourceStart, sourceEnd)
  }
  return {
    bitmap,
    width: frame.width,
    height: frame.height,
    subjectBounds: frame.subjectBounds
  }
}

async function decodeFrames(
  animations: Partial<Record<PetActionId, PetAtlasPackAnimation>>,
  sourceAtlas: DecodedSourceAtlas | null
): Promise<DecodedFrame[]> {
  const frames: DecodedFrame[] = []
  for (const pose of getPetAtlasActionKeys(animations)) {
    const animation = animations[pose]
    if (!animation) continue
    for (let index = 0; index < animation.frames.length; index += 1) {
      const source = animation.frames[index]
      let bitmap: Buffer
      let width: number
      let height: number
      let subjectBounds: DecodedFrame['subjectBounds']
      if (source.kind === 'file') {
        const png = await readFile(source.path)
        const image = nativeImage.createFromBuffer(png)
        if (image.isEmpty()) throw new Error(`Failed to decode pet atlas frame: ${source.path}`)
        ;({ width, height } = image.getSize())
        bitmap = image.toBitmap()
        subjectBounds = findPetSpriteSubjectBounds(bitmap, width, height)
      } else {
        if (!sourceAtlas) throw new Error('Pet atlas frame references a missing source atlas.')
        ;({ bitmap, width, height, subjectBounds } = extractAtlasFrameBitmap(sourceAtlas, source))
      }
      if (
        width <= 0 ||
        height <= 0 ||
        width + FRAME_PADDING * 2 > PET_ATLAS_MAX_TEXTURE_SIZE ||
        height + FRAME_PADDING * 2 > PET_ATLAS_MAX_TEXTURE_SIZE
      ) {
        throw new Error(`Pet atlas frame exceeds the texture limit: ${pose}[${index}]`)
      }
      frames.push({
        id: `${pose}:${index}`,
        pose,
        index,
        bitmap,
        width,
        height,
        durationMs: source.durationMs ?? PET_ATLAS_DEFAULT_FRAME_DURATION_MS,
        subjectBounds
      })
    }
  }
  return frames
}

function chooseLayout(frames: DecodedFrame[]): AtlasLayout {
  const packed: PackedFrame[] = []
  let atlasWidth = 0
  let rowY = 0

  const actionKeys = getPetAtlasActionKeys(
    Object.fromEntries(frames.map((frame) => [frame.pose, true]))
  )
  for (const pose of actionKeys) {
    const actionFrames = frames
      .filter((frame) => frame.pose === pose)
      .sort((left, right) => left.index - right.index)
    if (actionFrames.length === 0) continue
    const contentHeight = Math.max(...actionFrames.map((frame) => frame.height))
    let frameX = FRAME_PADDING
    for (const frame of actionFrames) {
      // 同一动作的帧从左到右排列，并共享底部基线，切帧时角色不会上下跳。
      packed.push({
        ...frame,
        x: frameX,
        y: rowY + FRAME_PADDING + contentHeight - frame.height
      })
      frameX += frame.width + FRAME_PADDING * 2
    }
    atlasWidth = Math.max(atlasWidth, frameX - FRAME_PADDING)
    rowY += contentHeight + FRAME_PADDING * 2
  }

  const layout = { width: atlasWidth, height: rowY, frames: packed }
  if (
    layout.width <= PET_ATLAS_PREFERRED_TEXTURE_SIZE &&
    layout.height <= PET_ATLAS_PREFERRED_TEXTURE_SIZE
  ) {
    return layout
  }
  if (layout.width <= PET_ATLAS_MAX_TEXTURE_SIZE && layout.height <= PET_ATLAS_MAX_TEXTURE_SIZE) {
    return layout
  }
  throw new Error(
    `Pet action rows cannot fit within ${PET_ATLAS_MAX_TEXTURE_SIZE}x${PET_ATLAS_MAX_TEXTURE_SIZE} without shrinking frames.`
  )
}

function renderAtlas(layout: AtlasLayout): Buffer {
  const bitmap = Buffer.alloc(layout.width * layout.height * 4)
  for (const frame of layout.frames) {
    for (let row = 0; row < frame.height; row += 1) {
      const sourceStart = row * frame.width * 4
      const sourceEnd = sourceStart + frame.width * 4
      const outputStart = ((frame.y + row) * layout.width + frame.x) * 4
      frame.bitmap.copy(bitmap, outputStart, sourceStart, sourceEnd)
    }
  }
  const image = nativeImage.createFromBitmap(bitmap, {
    width: layout.width,
    height: layout.height,
    scaleFactor: 1
  })
  if (image.isEmpty()) throw new Error('Failed to encode pet atlas image.')
  return image.toPNG()
}

function buildManifest(
  metadata: PetAtlasPackMetadata,
  layout: AtlasLayout,
  sourceAnimations: Partial<Record<PetActionId, PetAtlasPackAnimation>>,
  imageName: PetAtlasImageName,
  behaviors?: PetAtlasBehaviorMap
): PetAtlasDocument {
  const animations: Partial<Record<PetActionId, PetAtlasAnimation>> = {}
  for (const pose of getPetAtlasActionKeys(sourceAnimations)) {
    const frames = layout.frames
      .filter((frame) => frame.pose === pose)
      .sort((left, right) => left.index - right.index)
      .map((frame) => ({
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
        durationMs: frame.durationMs,
        subjectBounds: frame.subjectBounds
      }))
    if (frames.length > 0) {
      const label = sourceAnimations[pose]?.label?.trim()
      const description = sourceAnimations[pose]?.description?.trim()
      animations[pose] = {
        loop: sourceAnimations[pose]?.loop ?? true,
        ...(label ? { label } : {}),
        ...(description ? { description } : {}),
        frames
      }
    }
  }

  return parsePetAtlasDocument({
    ...metadata,
    atlasVersion: PET_ATLAS_VERSION,
    atlas: {
      image: imageName,
      width: layout.width,
      height: layout.height,
      anchor: 'bottom-center',
      layout: 'action-rows'
    },
    animations,
    ...(behaviors ? { behaviors } : {})
  })
}

async function replaceFileAtomically(path: string, data: Buffer | string): Promise<void> {
  const temporaryPath = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`)
  try {
    await writeFile(temporaryPath, data)
    await rename(temporaryPath, path)
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => undefined)
  }
}

async function readExistingManifest(outputDir: string): Promise<PetAtlasDocument | null> {
  const manifestPath = join(outputDir, 'pet.json')
  try {
    const content = await readFile(manifestPath, 'utf8')
    return parsePetAtlasDocument(JSON.parse(content.replace(/^\uFEFF/, '')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    // 已有目录若 manifest 损坏就直接停止，不能把它误当新目录继续覆盖用户文件。
    throw new Error(
      `Failed to read existing pet atlas manifest: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

/**
 * 打包只复制解码后的原始帧像素，尺寸和像素均不做重采样；布局失败时直接终止。
 */
export async function packPetAtlas(args: PetAtlasPackArgs): Promise<{
  manifest: PetAtlasDocument
  atlasPath: string
  manifestPath: string
}> {
  if (!args || typeof args !== 'object') throw new Error('Pet atlas pack arguments are required.')
  if (typeof args.outputDir !== 'string' || !args.outputDir.trim()) {
    throw new Error('Pet atlas output directory is required.')
  }
  const outputDir = resolve(args.outputDir)
  const existingManifest = await readExistingManifest(outputDir)
  const metadata = normalizeMetadata(args.metadata)
  const animations = normalizeSourceAnimations(args.animations)
  const behaviors = normalizeSourceBehaviors(
    args.behaviors ?? args.sourceAtlas?.manifest.behaviors ?? existingManifest?.behaviors
  )
  const sourceAtlas = await decodeSourceAtlas(args.sourceAtlas)
  const decodedFrames = await decodeFrames(animations, sourceAtlas)
  const layout = chooseLayout(decodedFrames)
  const atlasImageName: PetAtlasImageName =
    existingManifest?.atlas.image === PET_ATLAS_IMAGE_NAME
      ? PET_ATLAS_ALTERNATE_IMAGE_NAME
      : PET_ATLAS_IMAGE_NAME
  const manifest = buildManifest(metadata, layout, animations, atlasImageName, behaviors)
  const atlasPng = renderAtlas(layout)
  const atlasPath = join(outputDir, atlasImageName)
  const manifestPath = join(outputDir, 'pet.json')

  await mkdir(outputDir, { recursive: true })
  // 原地更新写入另一张槽位图，manifest 最后一次原子切换；任意时刻旧 manifest 都仍指向完整旧图。
  await replaceFileAtomically(atlasPath, atlasPng)
  await replaceFileAtomically(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  const previousAtlasPath = existingManifest ? join(outputDir, existingManifest.atlas.image) : null
  if (previousAtlasPath && previousAtlasPath !== atlasPath) {
    // 提交完成后旧图只剩清理价值；清理失败不能把已经成功的保存伪装成失败。
    await rm(previousAtlasPath, { force: true }).catch((error) => {
      console.warn(`[Pet] failed to remove stale atlas slot: ${previousAtlasPath}`, error)
    })
  }
  return { manifest, atlasPath, manifestPath }
}
