import { existsSync, realpathSync } from 'fs'
import { readdir, readFile, stat } from 'fs/promises'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'path'
import { randomUUID } from 'crypto'
import { getNativeWorker } from '../lib/native-worker'
import { getDataDir } from './database'
import {
  derivePetDreamHistoryTitle,
  PET_DREAM_HISTORY_MAX_PAGE_SIZE,
  PET_DREAM_HISTORY_PAGE_SIZE
} from '../../shared/pet-dream-history'

export interface PetDreamDbRow {
  id: string
  created_at: number
  title: string
  creative_prompt: string
  effective_prompt: string
  keywords_json: string
  theme_id: string | null
  theme_label: string | null
  dream_text: string
  sleep_talk: string
  emotion: string | null
  self_appears: number | null
  image_file_name: string | null
}

export interface PetDreamDbPage {
  rows: PetDreamDbRow[]
  total: number
}

export interface PetDreamSaveInput {
  id: string
  createdAt: number
  title: string
  creativePrompt: string
  effectivePrompt: string
  keywordsJson: string
  themeId?: string | null
  themeLabel?: string | null
  dreamText: string
  sleepTalk: string
  emotion?: string | null
  selfAppears?: boolean | null
  imageFileName?: string | null
}

interface PetDreamMutationResult {
  success: boolean
  changed: number
  error?: string | null
}

const PET_DREAM_DB_FILE = 'pet-dreams.db'
const PET_DREAM_ARCHIVE_SUBDIR = 'pet-dreams'
const LEGACY_TEXT_MAX_BYTES = 64 * 1024
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif'])

let initializePromise: Promise<void> | null = null
let legacyImportPromise: Promise<void> | null = null
let preparationPromise: Promise<void> | null = null

function getPetDreamDbPath(): string {
  return join(getDataDir(), PET_DREAM_DB_FILE)
}

export function getPetDreamArchiveDirectory(): string {
  return join(getDataDir(), PET_DREAM_ARCHIVE_SUBDIR)
}

function ensureImageFileName(filePath: string | null | undefined): string | null {
  const value = typeof filePath === 'string' ? filePath.trim() : ''
  if (!value) return null

  const archiveRoot = resolve(getPetDreamArchiveDirectory())
  const resolvedPath = resolve(value)
  const relativePath = relative(archiveRoot, resolvedPath)
  if (
    !relativePath ||
    relativePath === '..' ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath) ||
    relativePath.includes(sep)
  ) {
    throw new Error('Pet dream image must be inside the pet dream archive')
  }

  const extension = extname(resolvedPath).toLowerCase()
  if (!IMAGE_EXTENSIONS.has(extension)) {
    throw new Error('Unsupported pet dream image extension')
  }
  return basename(resolvedPath)
}

export function normalizePetDreamImageFileName(filePath: string | null | undefined): string | null {
  return ensureImageFileName(filePath)
}

export function resolvePetDreamImagePath(fileName: string | null | undefined): string | null {
  const value = typeof fileName === 'string' ? fileName.trim() : ''
  if (!value || basename(value) !== value) return null
  const archiveRoot = resolve(getPetDreamArchiveDirectory())
  const resolvedPath = resolve(join(archiveRoot, value))
  if (!existsSync(resolvedPath)) return null

  try {
    const realPath = realpathSync(resolvedPath)
    const relativePath = relative(archiveRoot, realPath)
    return relativePath && !relativePath.startsWith(`..${sep}`) && relativePath !== '..'
      ? realPath
      : null
  } catch {
    return null
  }
}

async function ensureInitialized(): Promise<void> {
  initializePromise ??= getNativeWorker()
    .request<{ success: boolean; dbPath: string; error?: string | null }>(
      'db/pet-dreams-initialize',
      { dbPath: getPetDreamDbPath() },
      120_000
    )
    .then((result) => {
      if (!result.success) {
        throw new Error(result.error || 'Native pet dream database initialization failed')
      }
    })
    .catch((error) => {
      initializePromise = null
      throw error
    })

  await initializePromise
}

export async function listPetDreamRows(): Promise<PetDreamDbRow[]> {
  await ensureInitialized()
  await ensurePetDreamHistoryPrepared()
  return requestRows()
}

export async function listPetDreamRowsPage(
  page = 1,
  pageSize = PET_DREAM_HISTORY_PAGE_SIZE
): Promise<PetDreamDbPage> {
  await ensureInitialized()
  await ensurePetDreamHistoryPrepared()

  const normalizedPage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1
  const normalizedPageSize = Number.isFinite(pageSize)
    ? Math.min(PET_DREAM_HISTORY_MAX_PAGE_SIZE, Math.max(1, Math.floor(pageSize)))
    : PET_DREAM_HISTORY_PAGE_SIZE
  return requestRowsPage(normalizedPage, normalizedPageSize)
}

async function requestRows(): Promise<PetDreamDbRow[]> {
  return getNativeWorker().request<PetDreamDbRow[]>(
    'db/pet-dreams-list',
    { dbPath: getPetDreamDbPath() },
    120_000
  )
}

async function requestRowsPage(page: number, pageSize: number): Promise<PetDreamDbPage> {
  return getNativeWorker().request<PetDreamDbPage>(
    'db/pet-dreams-list-page',
    { dbPath: getPetDreamDbPath(), page, pageSize },
    120_000
  )
}

async function ensurePetDreamHistoryPrepared(): Promise<void> {
  preparationPromise ??= (async () => {
    // legacy 导入和标题回填只做一次；滚动加载页不应反复扫描整张梦境库。
    const rows = await requestRows()
    await importLegacyArchive(rows)
    const rowsAfterImport = await requestRows()
    await backfillMissingPetDreamTitles(rowsAfterImport)
  })().catch((error) => {
    preparationPromise = null
    throw error
  })

  await preparationPromise
}

export async function savePetDreamRow(input: PetDreamSaveInput): Promise<void> {
  await ensureInitialized()
  const result = await getNativeWorker().request<PetDreamMutationResult>(
    'db/pet-dreams-save',
    { dbPath: getPetDreamDbPath(), ...input },
    120_000
  )
  if (!result.success) {
    throw new Error(result.error || 'Native pet dream record save failed')
  }
}

function toSaveInput(row: PetDreamDbRow, title: string): PetDreamSaveInput {
  return {
    id: row.id,
    createdAt: row.created_at,
    title,
    creativePrompt: row.creative_prompt,
    effectivePrompt: row.effective_prompt,
    keywordsJson: row.keywords_json,
    themeId: row.theme_id,
    themeLabel: row.theme_label,
    dreamText: row.dream_text,
    sleepTalk: row.sleep_talk,
    emotion: row.emotion,
    selfAppears: row.self_appears === null ? null : row.self_appears === 1,
    imageFileName: row.image_file_name
  }
}

async function backfillMissingPetDreamTitles(rows: PetDreamDbRow[]): Promise<void> {
  for (const row of rows) {
    if (row.title?.trim()) continue
    const title = derivePetDreamHistoryTitle(row.dream_text, row.created_at)
    try {
      await savePetDreamRow(toSaveInput(row, title))
    } catch (error) {
      // 单条回填失败不应阻断历史页；下次读取仍会重试未完成的记录。
      console.warn('[Pet] failed to backfill dream title:', error)
    }
  }
}

async function importLegacyArchive(existingRows: PetDreamDbRow[]): Promise<void> {
  if (!legacyImportPromise) {
    const knownImageFiles = new Set(
      existingRows
        .map((row) => row.image_file_name)
        .filter((value): value is string => Boolean(value))
    )
    const knownLegacyIds = new Set(
      existingRows.map((row) => row.id).filter((id) => id.startsWith('legacy:'))
    )
    legacyImportPromise = scanAndImportLegacyArchive(knownImageFiles, knownLegacyIds).finally(
      () => {
        legacyImportPromise = null
      }
    )
  }
  await legacyImportPromise
}

async function scanAndImportLegacyArchive(
  knownImageFiles: Set<string>,
  knownLegacyIds: Set<string>
): Promise<void> {
  const archiveDirectory = getPetDreamArchiveDirectory()
  let entries: Array<{ name: string; isFile: () => boolean }>
  try {
    entries = await readdir(archiveDirectory, { withFileTypes: true, encoding: 'utf8' })
  } catch {
    return
  }

  const imageByStem = new Map<string, string>()
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const extension = extname(entry.name).toLowerCase()
    if (IMAGE_EXTENSIONS.has(extension)) {
      imageByStem.set(entry.name.slice(0, -extension.length), entry.name)
    }
  }

  for (const entry of entries) {
    if (!entry.isFile() || extname(entry.name).toLowerCase() !== '.txt') continue
    const imageFileName = imageByStem.get(entry.name.slice(0, -4)) ?? null
    if (imageFileName && knownImageFiles.has(imageFileName)) continue

    const filePath = join(archiveDirectory, entry.name)
    let dreamText: string
    let fileMtimeMs = Date.now()
    try {
      const metadata = await stat(filePath)
      if (metadata.size > LEGACY_TEXT_MAX_BYTES) continue
      fileMtimeMs = metadata.mtimeMs
      dreamText = (await readFile(filePath, 'utf8')).trim()
    } catch {
      continue
    }
    if (!dreamText) continue

    const stem = entry.name.slice(0, -4)
    const legacyId = `legacy:${stem}`
    if (knownLegacyIds.has(legacyId)) continue
    const timestamp = Number.parseInt(stem.split('-')[0], 10)
    const createdAt = Number.isFinite(timestamp) && timestamp > 0 ? timestamp : fileMtimeMs
    try {
      await savePetDreamRow({
        id: legacyId,
        createdAt,
        title: derivePetDreamHistoryTitle(dreamText, createdAt),
        creativePrompt: '',
        effectivePrompt: '',
        keywordsJson: '[]',
        dreamText,
        sleepTalk: '',
        imageFileName
      })
    } catch (error) {
      // 单个旧归档损坏时继续导入其他梦境，历史页仍应保持可用。
      console.warn('[Pet] failed to import legacy dream archive:', error)
    }
  }
}

export function createPetDreamId(): string {
  return `pet-dream:${Date.now().toString(36)}:${randomUUID()}`
}
