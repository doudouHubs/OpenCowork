import { resolve } from 'path'
import type { PetAtlasPackArgs, PetAtlasPackResponse } from '../../shared/pet-atlas'
import { packPetAtlas } from '../image/pet-atlas-packer'
import { registerMessagePackHandler } from './messagepack-handler'

const outputDirectoryTails = new Map<string, Promise<void>>()

function getOutputDirectoryKey(outputDir: string): string {
  const canonicalPath = resolve(outputDir)
  return process.platform === 'win32' ? canonicalPath.toLowerCase() : canonicalPath
}

async function packPetAtlasSerially(args: PetAtlasPackArgs): Promise<PetAtlasPackResponse> {
  if (typeof args?.outputDir !== 'string' || !args.outputDir.trim()) {
    throw new Error('Pet atlas output directory is required.')
  }
  const key = getOutputDirectoryKey(args.outputDir)
  const previous = outputDirectoryTails.get(key) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolveGate) => {
    release = resolveGate
  })
  const tail = previous.catch(() => undefined).then(() => gate)
  outputDirectoryTails.set(key, tail)

  // atlas 与 manifest 是一个提交单元；同目录请求必须覆盖完整打包周期，而非只锁单次 rename。
  await previous.catch(() => undefined)
  try {
    return await packPetAtlas(args)
  } finally {
    release()
    if (outputDirectoryTails.get(key) === tail) outputDirectoryTails.delete(key)
  }
}

async function handlePetAtlasPack(args: PetAtlasPackArgs): Promise<PetAtlasPackResponse> {
  try {
    return await packPetAtlasSerially(args)
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

export function registerPetAtlasHandlers(): void {
  registerMessagePackHandler<PetAtlasPackArgs, PetAtlasPackResponse>(
    'image:pet-atlas-pack',
    handlePetAtlasPack
  )
}
