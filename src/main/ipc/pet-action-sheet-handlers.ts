import { randomUUID } from 'crypto'
import { nativeImage } from 'electron'
import { readFile, realpath, rm, stat, writeFile } from 'fs/promises'
import { homedir } from 'os'
import { dirname, extname, isAbsolute, join, parse, relative, resolve, sep } from 'path'
import { PET_ATLAS_MAX_TEXTURE_SIZE } from '../../shared/pet-atlas'
import {
  resolvePetActionSheetLayout,
  type PetActionSheetLayout,
  type PetActionSheetSplitArgs,
  type PetActionSheetSplitFrame,
  type PetActionSheetSplitResponse
} from '../../shared/pet-action-sheet'
import { registerMessagePackHandler } from './messagepack-handler'

const MAX_SOURCE_BYTES = 32 * 1024 * 1024
const PERSISTED_IMAGE_ROOTS = [
  join(homedir(), 'open-cowork', 'image'),
  join(homedir(), '.open-cowork', 'media', 'images')
]

interface ValidatedActionSheetRequest {
  sourcePath: string
  layout: PetActionSheetLayout
}

function isWithinRoot(filePath: string, root: string): boolean {
  const relativePath = relative(root, filePath)
  return (
    relativePath !== '' &&
    relativePath !== '..' &&
    !relativePath.startsWith(`..${sep}`) &&
    !isAbsolute(relativePath)
  )
}

async function resolvePersistedImagePath(filePath: string): Promise<string> {
  const requestedPath = resolve(filePath)
  if (extname(requestedPath).toLowerCase() !== '.png') {
    throw new Error('Pet action sheet splitting only accepts PNG files.')
  }

  const sourcePath = await realpath(requestedPath)
  if (extname(sourcePath).toLowerCase() !== '.png') {
    throw new Error('Pet action sheet source must resolve to a PNG file.')
  }
  const persistedRoots = await Promise.all(
    PERSISTED_IMAGE_ROOTS.map(async (root) => {
      try {
        return await realpath(root)
      } catch {
        return null
      }
    })
  )
  if (!persistedRoots.some((root) => root && isWithinRoot(sourcePath, root))) {
    throw new Error('Pet action sheet source is outside the persisted image directories.')
  }

  const sourceStat = await stat(sourcePath)
  if (!sourceStat.isFile()) {
    throw new Error('Pet action sheet source must be a regular PNG file.')
  }
  if (sourceStat.size < 1 || sourceStat.size > MAX_SOURCE_BYTES) {
    throw new Error('Pet action sheet source exceeds the 32 MiB size limit.')
  }
  return sourcePath
}

async function validateActionSheetRequest(
  args: PetActionSheetSplitArgs
): Promise<ValidatedActionSheetRequest> {
  const input = args as unknown
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Pet action sheet split arguments are required.')
  }
  const record = input as Record<string, unknown>
  if (typeof record.filePath !== 'string' || !record.filePath.trim()) {
    throw new Error('Pet action sheet requires a persisted PNG file path.')
  }
  if (typeof record.frameCount !== 'number') {
    throw new Error('Pet action sheet frame count must be an integer.')
  }

  return {
    sourcePath: await resolvePersistedImagePath(record.filePath),
    layout: resolvePetActionSheetLayout(record.frameCount)
  }
}

function resolveGridCrop(
  sourceWidth: number,
  sourceHeight: number,
  layout: PetActionSheetLayout,
  index: number
): { x: number; y: number; width: number; height: number } {
  const row = Math.floor(index / layout.columns)
  const column = index % layout.columns
  // 模型输出尺寸不一定能被列数整除；按比例落点让余数只分摊一个像素且不丢失边缘像素。
  const x = Math.floor((column * sourceWidth) / layout.columns)
  const right = Math.floor(((column + 1) * sourceWidth) / layout.columns)
  const y = Math.floor((row * sourceHeight) / layout.rows)
  const bottom = Math.floor(((row + 1) * sourceHeight) / layout.rows)
  const width = right - x
  const height = bottom - y
  if (width < 1 || height < 1) {
    throw new Error('Pet action sheet is too small for the requested grid layout.')
  }
  return { x, y, width, height }
}

async function splitPetActionSheet(
  args: PetActionSheetSplitArgs
): Promise<PetActionSheetSplitResponse> {
  const writtenPaths: string[] = []
  try {
    const { sourcePath, layout } = await validateActionSheetRequest(args)
    const sourceImage = nativeImage.createFromBuffer(await readFile(sourcePath))
    if (sourceImage.isEmpty()) {
      throw new Error('Failed to decode the pet action sheet PNG.')
    }

    const { width: sourceWidth, height: sourceHeight } = sourceImage.getSize()
    if (
      sourceWidth < layout.columns ||
      sourceHeight < layout.rows ||
      sourceWidth > PET_ATLAS_MAX_TEXTURE_SIZE ||
      sourceHeight > PET_ATLAS_MAX_TEXTURE_SIZE
    ) {
      throw new Error('Pet action sheet dimensions are outside the supported grid range.')
    }

    const sourceName = parse(sourcePath).name
    const outputDir = dirname(sourcePath)
    const frames: PetActionSheetSplitFrame[] = []
    for (let index = 0; index < layout.frameCount; index += 1) {
      const crop = resolveGridCrop(sourceWidth, sourceHeight, layout, index)
      const frameImage = sourceImage.crop(crop)
      const { width, height } = frameImage.getSize()
      if (frameImage.isEmpty() || width !== crop.width || height !== crop.height) {
        throw new Error(`Failed to crop pet action sheet frame ${index + 1}.`)
      }
      const png = frameImage.toPNG()
      if (png.length === 0) {
        throw new Error(`Failed to encode pet action sheet frame ${index + 1}.`)
      }

      const outputPath = join(
        outputDir,
        `${sourceName}-frame-${index + 1}-${randomUUID()}.png`
      )
      // 新文件在返回前不对 Renderer 可见；失败时统一清理，避免一组动画混进半截帧。
      writtenPaths.push(outputPath)
      await writeFile(outputPath, png)
      frames.push({ filePath: outputPath, data: png.toString('base64'), width, height })
    }

    return { layout, frames }
  } catch (error) {
    await Promise.all(writtenPaths.map((path) => rm(path, { force: true }).catch(() => undefined)))
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

export function registerPetActionSheetHandlers(): void {
  registerMessagePackHandler<PetActionSheetSplitArgs, PetActionSheetSplitResponse>(
    'image:pet-action-sheet-split',
    splitPetActionSheet
  )
}
