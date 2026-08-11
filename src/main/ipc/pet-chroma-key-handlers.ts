import { app, nativeImage } from 'electron'
import { randomUUID } from 'crypto'
import { readFile, writeFile } from 'fs/promises'
import { dirname, extname, join, parse } from 'path'
import {
  applyPetChromaKey,
  type PetChromaKeyColor,
  type PetChromaKeyStats
} from '../image/pet-chroma-key'
import { registerMessagePackHandler } from './messagepack-handler'

interface PetChromaKeyArgs {
  filePath?: string
  data?: string
  keyColor?: string
}

interface PetChromaKeyResponse {
  filePath?: string
  mediaType?: 'image/png'
  data?: string
  stats?: PetChromaKeyStats
  error?: string
}

async function readSource(args: PetChromaKeyArgs): Promise<{ buffer: Buffer; filePath?: string }> {
  if (typeof args.filePath === 'string' && args.filePath.trim()) {
    return { buffer: await readFile(args.filePath), filePath: args.filePath }
  }
  if (typeof args.data === 'string' && args.data.trim()) {
    return { buffer: Buffer.from(args.data, 'base64') }
  }
  throw new Error('Missing generated pet image data for green-screen removal.')
}

function buildOutputPath(sourcePath: string): string {
  const parsed = parse(sourcePath)
  return join(
    dirname(sourcePath),
    `${parsed.name}-chroma-${randomUUID()}${extname(sourcePath) || '.png'}`
  )
}

function parseKeyColor(value: unknown): PetChromaKeyColor | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new Error('Pet chroma-key color must be a hex string.')
  const match = /^#?([0-9a-f]{6})$/i.exec(value.trim())
  if (!match) throw new Error(`Invalid pet chroma-key color: ${value}`)
  const hex = match[1]
  return {
    red: Number.parseInt(hex.slice(0, 2), 16),
    green: Number.parseInt(hex.slice(2, 4), 16),
    blue: Number.parseInt(hex.slice(4, 6), 16)
  }
}

async function handlePetChromaKey(args: PetChromaKeyArgs): Promise<PetChromaKeyResponse> {
  try {
    const source = await readSource(args)
    const image = nativeImage.createFromBuffer(source.buffer)
    if (image.isEmpty()) throw new Error('Failed to decode the generated pet image.')

    const { width, height } = image.getSize()
    const keyed = applyPetChromaKey(image.toBitmap(), width, height, {
      expectedKeyColor: parseKeyColor(args.keyColor)
    })
    const outputImage = nativeImage.createFromBitmap(keyed.bitmap, {
      width,
      height,
      scaleFactor: 1
    })
    const png = outputImage.toPNG()

    // 生成文件已由图像持久化流程落盘；色键结果与原图并存，失败时仍可定位原始响应。
    const outputPath = buildOutputPath(
      source.filePath ?? join(app.getPath('temp'), `pet-chroma-source-${randomUUID()}.png`)
    )
    await writeFile(outputPath, png)

    console.info('[PetStudio] Green-screen removal completed', {
      width,
      height,
      mode: keyed.stats.mode,
      keyColor: keyed.stats.keyColor,
      keyColorSource: keyed.stats.keyColorSource,
      borderCoverage: Number(keyed.stats.borderCoverage.toFixed(3)),
      transparentRatio: Number(keyed.stats.transparentRatio.toFixed(3)),
      partialAlphaRatio: Number(keyed.stats.partialAlphaRatio.toFixed(3))
    })

    return {
      filePath: outputPath,
      mediaType: 'image/png',
      data: png.toString('base64'),
      stats: keyed.stats
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

export function registerPetChromaKeyHandlers(): void {
  registerMessagePackHandler<PetChromaKeyArgs, PetChromaKeyResponse>(
    'image:pet-chroma-key',
    handlePetChromaKey
  )
}
