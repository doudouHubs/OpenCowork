import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { ipcStorage } from '@renderer/lib/ipc/ipc-storage'
import { ipcClient } from '@renderer/lib/ipc/ipc-client'
import { parsePetAtlasDocument, type PetAtlasDocument } from '../../../shared/pet-atlas'

export interface PetSkin {
  /** Directory name under ~/.open-cowork/pets — doubles as the skin id. */
  id: string
  name: string
  path: string
  subject?: string
  modelId?: string
  createdAt?: number
  updatedAt?: number
  atlasPath: string
  manifest: PetAtlasDocument
}

interface DirEntry {
  name: string
  path: string
  type: 'directory' | 'file'
}

interface PetSkinStore {
  /** Scanned from disk; not persisted. */
  skins: PetSkin[]
  activeSkinId: string | null
  scanning: boolean
  petsDir: string | null
  scan: () => Promise<void>
  setActiveSkin: (id: string | null) => void
}

let cachedPetsDir: string | null = null
let scanInFlight: Promise<void> | null = null
const SKIN_SNAPSHOT_MAX_ATTEMPTS = 3
const PET_SKIN_SCAN_LIMIT = 300

/** ~/.open-cowork/pets — one subdirectory per pet skin. */
export async function getPetsDir(): Promise<string> {
  if (cachedPetsDir) return cachedPetsDir
  const home = String(await ipcClient.invoke('app:homedir'))
  cachedPetsDir = `${home}/.open-cowork/pets`
  return cachedPetsDir
}

async function listDir(path: string): Promise<DirEntry[]> {
  const result = await ipcClient.invoke('fs:list-dir', { path, limit: PET_SKIN_SCAN_LIMIT })
  if (Array.isArray(result)) return result as DirEntry[]
  const error =
    result && typeof result === 'object' && 'error' in result
      ? String((result as { error?: unknown }).error)
      : 'Directory listing did not return an array.'
  // 列目录失败不能伪装成空目录，否则一次 IPC 故障就会被误判为用户删除了活动皮肤。
  throw new Error(error)
}

async function readSkinMeta(path: string): Promise<unknown> {
  try {
    const doc = (await ipcClient.invoke('fs:read-document', { path })) as {
      content?: string
    } | null
    const parsed: unknown = doc?.content ? JSON.parse(doc.content.replace(/^\uFEFF/, '')) : null
    return parsed
  } catch {
    return null
  }
}

async function scanSkinDirectory(entry: DirEntry): Promise<PetSkin | null> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < SKIN_SNAPSHOT_MAX_ATTEMPTS; attempt += 1) {
    const initialFiles = await listDir(entry.path)
    const metaFile = initialFiles.find(
      (item) => item.type === 'file' && item.name === 'pet.json'
    )
    if (!metaFile) return null

    try {
      const manifestBefore = parsePetAtlasDocument(await readSkinMeta(metaFile.path))
      const currentFiles = await listDir(entry.path)
      const atlasFile = currentFiles.find(
        (item) =>
          item.type === 'file' && item.name.toLowerCase() === manifestBefore.atlas.image
      )
      const manifestAfter = parsePetAtlasDocument(await readSkinMeta(metaFile.path))

      // 双槽切换可能正好发生在两次 IPC 之间；只有前后 manifest 和目标槽一致才提交快照。
      if (!atlasFile || JSON.stringify(manifestBefore) !== JSON.stringify(manifestAfter)) {
        lastError = new Error('Pet atlas changed while its directory was being scanned.')
        continue
      }
      return {
        id: entry.name,
        name: manifestAfter.name,
        path: entry.path,
        subject: manifestAfter.subject,
        modelId: manifestAfter.modelId,
        createdAt: manifestAfter.createdAt,
        updatedAt: manifestAfter.updatedAt,
        atlasPath: atlasFile.path,
        manifest: manifestAfter
      }
    } catch (error) {
      lastError = error
    }
  }

  // 严格 atlas-only：稳定重试后仍损坏的目录不进入列表，避免运行到一半才切回其他角色。
  console.warn(`[Pet] ignored invalid atlas skin: ${entry.path}`, lastError)
  return null
}

export const usePetSkinStore = create<PetSkinStore>()(
  persist(
    (set, get) => ({
      skins: [],
      activeSkinId: null,
      scanning: false,
      petsDir: null,

      scan: async () => {
        if (scanInFlight) {
          await scanInFlight
          // 保存可能发生在上一轮列目录之后；等待者必须再拿到至少一轮更新后的扫描结果。
          if (scanInFlight) return scanInFlight
        }
        const task = (async () => {
          set({ scanning: true })
          try {
            const dir = await getPetsDir()
            await ipcClient.invoke('fs:mkdir', { path: dir })
            const entries = await listDir(dir)
            const directoryListComplete = entries.length < PET_SKIN_SCAN_LIMIT
            const directories = entries.filter((item) => item.type === 'directory')
            const directoryIds = new Set(directories.map((entry) => entry.name))
            const skins: PetSkin[] = []
            for (const entry of directories) {
              const skin = await scanSkinDirectory(entry)
              if (skin) skins.push(skin)
            }
            const activeSkinId = get().activeSkinId
            if (activeSkinId && directoryIds.has(activeSkinId)) {
              const activeSnapshot = get().skins.find((skin) => skin.id === activeSkinId)
              if (activeSnapshot && !skins.some((skin) => skin.id === activeSkinId)) {
                // 目录仍存在但本轮快照不稳定时沿用已加载版本，避免宠物闪退或永久消失。
                skins.push(activeSnapshot)
              }
            }
            skins.sort(
              (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || a.id.localeCompare(b.id)
            )
            set({
              skins,
              petsDir: dir,
              // 只有成功列出的顶层目录明确不存在时才校正选择；manifest/槽位失败不等于删除。
              ...(activeSkinId && directoryListComplete && !directoryIds.has(activeSkinId)
                ? { activeSkinId: null }
                : {})
            })
          } catch (error) {
            console.error('[Pet] skin scan failed:', error)
          } finally {
            set({ scanning: false })
          }
        })()
        scanInFlight = task
        try {
          await task
        } finally {
          if (scanInFlight === task) scanInFlight = null
        }
      },

      setActiveSkin: (id) => set({ activeSkinId: id })
    }),
    {
      name: 'opencowork-pet-skins',
      storage: createJSONStorage(() => ipcStorage),
      version: 1,
      migrate: (state) => ({
        activeSkinId:
          state && typeof state === 'object'
            ? ((state as { activeSkinId?: string | null }).activeSkinId ?? null)
            : null
      }),
      partialize: (state) => ({ activeSkinId: state.activeSkinId })
    }
  )
)
