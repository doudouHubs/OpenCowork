import { app, BrowserWindow, powerMonitor, screen } from 'electron'
import { join } from 'path'
import { homedir } from 'os'
import { cp, mkdir, readFile, readdir, rm, stat } from 'fs/promises'
import { PET_POSE_KEYS } from '../../shared/pet-atlas'
import { registerMessagePackHandler } from './messagepack-handler'
import { safeSendMessagePackToAllWindows, safeSendMessagePackToWindow } from '../window-ipc'
import { recordPetChatDiagnostic } from '../pet-chat-diagnostics'
import { validatePetAutomationPayload, type PetAutomationJobPayload } from '../../shared/pet-plan'
import {
  PET_DREAM_HISTORY_EMOTIONS,
  PET_DREAM_HISTORY_MAX_PAGE_SIZE,
  PET_DREAM_HISTORY_PAGE_SIZE,
  normalizePetDreamHistoryTitle,
  type PetDreamHistoryEmotion,
  type PetDreamHistoryPage,
  type PetDreamHistoryPageRequest,
  type PetDreamHistoryRecord,
  type SavePetDreamHistoryInput
} from '../../shared/pet-dream-history'
import {
  createPetDreamId,
  listPetDreamRows,
  listPetDreamRowsPage,
  normalizePetDreamImageFileName,
  resolvePetDreamImagePath,
  savePetDreamRow
} from '../db/pet-dreams-dao'
import {
  decodePersistedStoreState,
  initializeSettingsCache,
  readSettings,
  setSettingsValue
} from './settings-handlers'

const PET_WINDOW_HEIGHT = 380
const PET_ENABLED_SETTINGS_KEY = 'petDesktopEnabled'
const PET_EXP_SETTINGS_KEY = 'opencowork-pet-exp'
const PET_EXP_LOG_LIMIT = 100

type PetExpAddArgs = {
  id: string
  at: number
  model: string
  tokens: number
  premium: boolean
  exp: number
}

type PetWindowDeps = {
  loadRendererWindow: (window: BrowserWindow, searchParams?: URLSearchParams) => Promise<void>
  showMainWindow: () => void
}

type PetTtsStreamArgs = {
  requestId: string
  provider?: {
    baseUrl?: string
    apiKey?: string
    model?: string
    requestOverrides?: { headers?: Record<string, string>; body?: Record<string, unknown> }
  }
  input?: string
  voice?: string
  instruction?: string
  chatStyle?: string
}

const petTtsStreams = new Map<string, AbortController>()

function normalizePetDreamEmotion(value: unknown): PetDreamHistoryEmotion | null {
  return typeof value === 'string' &&
    PET_DREAM_HISTORY_EMOTIONS.includes(value as PetDreamHistoryEmotion)
    ? (value as PetDreamHistoryEmotion)
    : null
}

function parsePetDreamKeywords(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed)) return []
    return [
      ...new Set(
        parsed
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter(Boolean)
      )
    ]
  } catch {
    return []
  }
}

function normalizePetDreamHistoryPageRequest(
  args: PetDreamHistoryPageRequest | null | undefined
): Required<PetDreamHistoryPageRequest> {
  const page =
    typeof args?.page === 'number' && Number.isFinite(args.page)
      ? Math.max(1, Math.floor(args.page))
      : 1
  const pageSize =
    typeof args?.pageSize === 'number' && Number.isFinite(args.pageSize)
      ? Math.min(PET_DREAM_HISTORY_MAX_PAGE_SIZE, Math.max(1, Math.floor(args.pageSize)))
      : PET_DREAM_HISTORY_PAGE_SIZE
  return { page, pageSize }
}

function toPetDreamHistoryRecord(
  row: Awaited<ReturnType<typeof listPetDreamRows>>[number]
): PetDreamHistoryRecord {
  return {
    id: row.id,
    createdAt: row.created_at,
    title: normalizePetDreamHistoryTitle(row.title, row.dream_text, row.created_at),
    creativePrompt: row.creative_prompt,
    effectivePrompt: row.effective_prompt,
    keywords: parsePetDreamKeywords(row.keywords_json),
    themeId: row.theme_id,
    themeLabel: row.theme_label,
    dream: row.dream_text,
    sleepTalk: row.sleep_talk,
    emotion: normalizePetDreamEmotion(row.emotion),
    selfAppears: row.self_appears === null ? null : row.self_appears === 1,
    imagePath: resolvePetDreamImagePath(row.image_file_name)
  }
}

function normalizePetDreamHistoryInput(args: SavePetDreamHistoryInput | null | undefined) {
  const source = args ?? ({} as SavePetDreamHistoryInput)
  const dream = typeof source.dream === 'string' ? source.dream.trim() : ''
  if (!dream) throw new Error('Pet dream result must not be empty')

  const keywords = Array.isArray(source.keywords)
    ? [
        ...new Set(
          source.keywords
            .filter((keyword): keyword is string => typeof keyword === 'string')
            .map((keyword) => keyword.trim())
            .filter(Boolean)
        )
      ]
    : []
  const emotion = normalizePetDreamEmotion(source.emotion)
  const selfAppears = typeof source.selfAppears === 'boolean' ? source.selfAppears : null
  const createdAt =
    typeof source.createdAt === 'number' && Number.isFinite(source.createdAt)
      ? Math.round(source.createdAt)
      : Date.now()

  return {
    id: typeof source.id === 'string' && source.id.trim() ? source.id.trim() : createPetDreamId(),
    createdAt,
    title: normalizePetDreamHistoryTitle(source.title, dream, createdAt),
    creativePrompt: typeof source.creativePrompt === 'string' ? source.creativePrompt : '',
    effectivePrompt: typeof source.effectivePrompt === 'string' ? source.effectivePrompt : '',
    keywordsJson: JSON.stringify(keywords),
    themeId:
      typeof source.themeId === 'string' && source.themeId.trim() ? source.themeId.trim() : null,
    themeLabel:
      typeof source.themeLabel === 'string' && source.themeLabel.trim()
        ? source.themeLabel.trim()
        : null,
    dreamText: dream,
    sleepTalk: typeof source.sleepTalk === 'string' ? source.sleepTalk.trim() : '',
    emotion,
    selfAppears,
    imageFileName: normalizePetDreamImageFileName(source.imagePath)
  }
}

async function streamChatTts(
  args: PetTtsStreamArgs,
  signal: AbortSignal,
  onChunk: (base64Pcm: string) => void
): Promise<void> {
  const provider = args.provider!
  const baseUrl = (provider.baseUrl || 'https://api.openai.com/v1').trim().replace(/\/+$/, '')
  const input = args.input!.trim()
  const instruction = args.instruction?.trim()

  // Same two message shapes as the native worker's non-streaming path:
  // MiMo speaks the assistant message verbatim; OpenAI audio models get a
  // read-aloud instruction in a user message.
  const messages: Array<{ role: string; content: string }> = []
  if (args.chatStyle === 'instruct') {
    const directive = instruction
      ? `Read the following text aloud exactly as written. Do not add, omit or change anything. Speaking style: ${instruction}`
      : 'Read the following text aloud exactly as written. Do not add, omit or change anything.'
    messages.push({ role: 'user', content: `${directive}\n\n${input}` })
  } else {
    if (instruction) messages.push({ role: 'user', content: instruction })
    messages.push({ role: 'assistant', content: input })
  }

  const body: Record<string, unknown> = {
    model: provider.model,
    modalities: ['text', 'audio'],
    messages,
    audio: args.voice ? { format: 'pcm16', voice: args.voice } : { format: 'pcm16' },
    stream: true,
    ...(provider.requestOverrides?.body ?? {})
  }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${provider.apiKey ?? ''}`,
      ...(provider.requestOverrides?.headers ?? {})
    },
    body: JSON.stringify(body),
    signal
  })
  if (!response.ok || !response.body) {
    const text = await response.text().catch(() => '')
    throw new Error(`TTS stream failed HTTP ${response.status}: ${text.slice(0, 300)}`)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let newline: number
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (!payload || payload === '[DONE]') continue
      try {
        const json = JSON.parse(payload) as {
          choices?: Array<{ delta?: { audio?: { data?: string } } }>
        }
        const data = json.choices?.[0]?.delta?.audio?.data
        if (typeof data === 'string' && data.length > 0) onChunk(data)
      } catch {
        // keep-alives / non-JSON lines
      }
    }
  }
}

let petWindow: BrowserWindow | null = null
let deps: PetWindowDeps | null = null
let opening = false
let petStudioDirty = false
let petAutomationReady = false

type PetAutomationEventPayload = PetAutomationJobPayload & {
  jobId: string
  firedAt: number
}

const pendingPetAutomationEvents: PetAutomationEventPayload[] = []
const PET_AUTOMATION_EVENT_MAX_AGE_MS = 5 * 60_000

export function isPetStudioDirty(): boolean {
  return petStudioDirty
}

export function clearPetStudioDirty(): void {
  petStudioDirty = false
}

export function isPetWindowOpen(): boolean {
  return !!petWindow && !petWindow.isDestroyed()
}

function flushPetAutomationEvents(): void {
  if (!petAutomationReady || !isPetWindowOpen() || !petWindow) return
  const now = Date.now()
  const pending = pendingPetAutomationEvents.splice(0, pendingPetAutomationEvents.length)
  for (const payload of pending) {
    if (now - payload.firedAt > PET_AUTOMATION_EVENT_MAX_AGE_MS) continue
    safeSendMessagePackToWindow(petWindow, 'pet:automation-fired', payload)
  }
}

/**
 * Cron 在主进程触发计划时只负责投递，实际动作必须回到 PetView 执行。
 * 自动开窗后等待 renderer ready，解决启动时窗口尚未挂载导致的事件丢失。
 */
export function dispatchPetAutomationEvent(payload: PetAutomationEventPayload): void {
  const validation = validatePetAutomationPayload(payload)
  if (!validation.ok) {
    console.error('[Pet] Refusing invalid automation payload:', validation.error)
    return
  }

  if (!isPetWindowOpen() || !petAutomationReady) {
    if (pendingPetAutomationEvents.length >= 32) pendingPetAutomationEvents.shift()
    pendingPetAutomationEvents.push(payload)
    if (!isPetWindowOpen()) void openPetWindow()
    return
  }
  safeSendMessagePackToWindow(petWindow!, 'pet:automation-fired', payload)
}

export function isPetEnabled(): boolean {
  return readSettings()[PET_ENABLED_SETTINGS_KEY] === true
}

function broadcastPetWindowChanged(): void {
  safeSendMessagePackToAllWindows('pet-window:changed', { open: isPetWindowOpen() })
}

async function persistPetEnabled(enabled: boolean): Promise<void> {
  try {
    await setSettingsValue(PET_ENABLED_SETTINGS_KEY, enabled ? true : undefined)
  } catch (error) {
    console.error('[Pet] Failed to persist pet enabled state:', error)
  }
}

export async function openPetWindow(): Promise<void> {
  if (!deps || opening) return

  if (isPetWindowOpen()) {
    petWindow?.showInactive()
    return
  }

  opening = true
  petAutomationReady = false
  const workArea = screen.getPrimaryDisplay().workArea
  const height = Math.min(PET_WINDOW_HEIGHT, workArea.height)

  const window = new BrowserWindow({
    x: workArea.x,
    y: workArea.y + workArea.height - height,
    width: workArea.width,
    height,
    show: false,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    alwaysOnTop: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  petWindow = window
  window.setAlwaysOnTop(true, 'floating')
  if (process.platform === 'darwin') {
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  }
  // Click-through by default; the renderer re-enables mouse events while the
  // pointer is over the pet, its menu or HUD.
  window.setIgnoreMouseEvents(true, { forward: true })

  window.on('ready-to-show', () => {
    // Re-apply on macOS: ignore state set before the first paint can be lost.
    window.setIgnoreMouseEvents(true, { forward: true })
    window.showInactive()
  })

  window.on('closed', () => {
    if (petWindow === window) {
      petWindow = null
    }
    petAutomationReady = false
    broadcastPetWindowChanged()
  })

  try {
    await deps.loadRendererWindow(window, new URLSearchParams({ appView: 'pet' }))
    if (!window.isDestroyed()) {
      window.setIgnoreMouseEvents(true, { forward: true })
    }
    broadcastPetWindowChanged()
  } catch (error) {
    petWindow = null
    if (!window.isDestroyed()) {
      window.destroy()
    }
    console.error('[Pet] Failed to open pet window:', error)
  } finally {
    opening = false
  }
}

export function closePetWindow(): void {
  if (!isPetWindowOpen()) return
  const window = petWindow
  petWindow = null
  window?.destroy()
  broadcastPetWindowChanged()
}

export async function togglePetWindow(): Promise<void> {
  if (isPetWindowOpen()) {
    closePetWindow()
    await persistPetEnabled(false)
    return
  }
  await openPetWindow()
  await persistPetEnabled(true)
}

export async function openPetWindowOnStartupIfEnabled(): Promise<void> {
  // 设置缓存与其他启动任务并行加载；恢复宠物前必须等待真实持久化值，
  // 否则 Native Worker 较慢时会把“尚未水合”误判成“用户未启用”。
  await initializeSettingsCache()
  if (isPetEnabled()) {
    await openPetWindow()
  }
}

function getBundledPetDirCandidates(): string[] {
  if (!app.isPackaged) {
    return [join(app.getAppPath(), 'resources', 'pets')]
  }
  return [
    join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'pets'),
    join(process.resourcesPath, 'resources', 'pets')
  ]
}

async function readPetAssetVersion(path: string): Promise<number> {
  try {
    const raw = (await readFile(path, 'utf8')).replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw) as { assetVersion?: unknown }
    return typeof parsed.assetVersion === 'number' ? parsed.assetVersion : 0
  } catch {
    return 0
  }
}

/**
 * 安装或修复内置皮肤。只有资源版本升级时才整体替换内置 atlas；普通启动仍保持补缺语义，
 * 不会对用户生成的皮肤执行扫描、裁剪或重新打包。
 */
export async function installBuiltinPets(): Promise<void> {
  try {
    const targetRoot = join(homedir(), '.open-cowork', 'pets')
    await mkdir(targetRoot, { recursive: true })

    for (const candidate of getBundledPetDirCandidates()) {
      let entries: string[]
      try {
        entries = await readdir(candidate)
      } catch {
        continue
      }
      for (const entry of entries) {
        const source = join(candidate, entry)
        try {
          if (!(await stat(source)).isDirectory()) continue
        } catch {
          continue
        }
        const targetDir = join(targetRoot, entry)
        await mkdir(targetDir, { recursive: true })

        const sourceVersion = await readPetAssetVersion(join(source, 'pet.json'))
        const targetVersion = await readPetAssetVersion(join(targetDir, 'pet.json'))
        const upgradingAtlas = sourceVersion > targetVersion

        let installed = 0
        const files = (await readdir(source)).sort((left, right) => {
          // atlas 必须先落盘，pet.json 最后提交，避免扫描器短暂读到一个缺图 manifest。
          if (left === 'pet.json') return 1
          if (right === 'pet.json') return -1
          return left.localeCompare(right)
        })
        for (const file of files) {
          const sourceFile = join(source, file)
          try {
            if (!(await stat(sourceFile)).isFile()) continue
          } catch {
            continue
          }
          const targetFile = join(targetDir, file)
          if (!upgradingAtlas) {
            try {
              await stat(targetFile)
              continue
            } catch {
              // 缺失文件按内置资源补齐。
            }
          }
          await cp(sourceFile, targetFile, { force: upgradingAtlas })
          installed++
        }
        if (upgradingAtlas) {
          // 内置 atlas 升级成功后清理旧版独立动作图；自定义皮肤不经过这条路径。
          await Promise.all(
            PET_POSE_KEYS.map((pose) =>
              rm(join(targetDir, `${pose}.png`), { force: true }).catch(() => undefined)
            )
          )
        }
        if (installed > 0) {
          console.log(`[Pet] Installed built-in pet files: ${entry} (+${installed})`)
        }
      }
      break // first existing candidate wins
    }
  } catch (error) {
    console.error('[Pet] Failed to install built-in pets:', error)
  }
}

export function registerPetHandlers(petDeps: PetWindowDeps): void {
  deps = petDeps

  registerMessagePackHandler<unknown>('pet:chat-diagnostic', (args) => ({
    accepted: recordPetChatDiagnostic(args)
  }))

  registerMessagePackHandler<void>('pet-window:open', async () => {
    await openPetWindow()
    await persistPetEnabled(true)
    return { open: isPetWindowOpen() }
  })

  registerMessagePackHandler<void>('pet-window:close', async () => {
    closePetWindow()
    await persistPetEnabled(false)
    return { open: false }
  })

  registerMessagePackHandler<void>('pet-window:status', () => ({
    open: isPetWindowOpen(),
    enabled: isPetEnabled()
  }))

  registerMessagePackHandler<void>('pet:automation-ready', (_args, event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window || window !== petWindow || window.isDestroyed()) return { ready: false }
    petAutomationReady = true
    flushPetAutomationEvents()
    return { ready: true }
  })

  registerMessagePackHandler<{ ignore?: boolean }>('pet-window:set-ignore-mouse', (args, event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window || window !== petWindow || window.isDestroyed()) return
    window.setIgnoreMouseEvents(args?.ignore !== false, { forward: true })
  })

  // The pet window is non-focusable by default; the chat input needs the
  // window to accept keyboard focus while it is open.
  registerMessagePackHandler<{ focusable?: boolean }>('pet-window:set-focusable', (args, event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window || window !== petWindow || window.isDestroyed()) return
    const focusable = args?.focusable === true
    if (focusable) {
      window.setFocusable(true)
      // show() (not showInactive) is what makes a previously non-focusable
      // window become the key window on macOS; re-assert always-on-top after
      // the focusable toggle.
      window.show()
      window.focus()
      window.setAlwaysOnTop(true, 'floating')
    } else {
      // Hand key status back before the toggle; setFocusable resets the
      // window level on macOS, which blinks unless always-on-top is
      // re-asserted and the window is re-ordered without taking focus.
      window.blur()
      window.setFocusable(false)
      window.setAlwaysOnTop(true, 'floating')
      window.showInactive()
    }
  })

  // Seconds since the last user input, for the pet's doze/welcome-back
  // behavior when the user steps away from the computer.
  registerMessagePackHandler<void>('pet-window:idle-seconds', () => {
    return powerMonitor.getSystemIdleTime()
  })

  // Streaming chat-audio TTS (MiMo / gpt-4o-audio, stream: true, pcm16):
  // SSE audio deltas are forwarded as 'pet:tts-stream-event' chunks so the
  // renderer can start playback while synthesis is still running. The
  // invoke itself resolves when the stream ends.
  registerMessagePackHandler<PetTtsStreamArgs>('pet:tts-stream', async (args) => {
    const requestId = args?.requestId
    if (!requestId || !args?.provider || !args?.input?.trim()) {
      throw new Error('invalid tts stream request')
    }
    const controller = new AbortController()
    petTtsStreams.set(requestId, controller)
    try {
      await streamChatTts(args, controller.signal, (data) => {
        safeSendMessagePackToAllWindows('pet:tts-stream-event', {
          requestId,
          type: 'chunk',
          data
        })
      })
      return { ok: true }
    } finally {
      petTtsStreams.delete(requestId)
    }
  })

  registerMessagePackHandler<{ requestId?: string }>('pet:tts-cancel', (args) => {
    if (args?.requestId) petTtsStreams.get(args.requestId)?.abort()
  })

  // Cross-window pet state relay: settings window broadcasts skin/profile
  // changes; the pet window (a separate renderer) picks them up live.
  registerMessagePackHandler<{ kind: string; payload?: unknown }>('pet:sync', (args) => {
    safeSendMessagePackToAllWindows('pet:sync-event', args ?? { kind: 'unknown' })
  })

  registerMessagePackHandler<PetDreamHistoryPageRequest, PetDreamHistoryPage>(
    'pet:dream-history:list',
    async (args) => {
      const request = normalizePetDreamHistoryPageRequest(args)
      const result = await listPetDreamRowsPage(request.page, request.pageSize)
      const total = Math.max(0, Math.floor(result.total))
      const totalPages = total > 0 ? Math.ceil(total / request.pageSize) : 0
      return {
        records: result.rows.map(toPetDreamHistoryRecord),
        page: request.page,
        pageSize: request.pageSize,
        total,
        totalPages,
        hasNext: request.page < totalPages,
        hasPrevious: request.page > 1 && totalPages > 0
      }
    }
  )

  registerMessagePackHandler<SavePetDreamHistoryInput>('pet:dream-history:save', async (args) => {
    const input = normalizePetDreamHistoryInput(args)
    await savePetDreamRow(input)
    safeSendMessagePackToAllWindows('pet:sync-event', {
      kind: 'dream-record',
      payload: { id: input.id }
    })
    return { id: input.id }
  })

  // From the pet's context menu: focus the main window on the pet studio.
  registerMessagePackHandler<void>('pet:open-studio', () => {
    deps?.showMainWindow()
    safeSendMessagePackToAllWindows('pet:sync-event', { kind: 'open-studio' })
  })

  registerMessagePackHandler<{ dirty?: boolean }>('pet-studio:set-dirty', (args) => {
    petStudioDirty = args?.dirty === true
    return { dirty: petStudioDirty }
  })

  // Pet experience ledger. The main process is the single writer so that
  // multiple renderer windows recording usage can't clobber each other.
  registerMessagePackHandler<PetExpAddArgs>('pet:exp-add', async (args) => {
    if (!args || typeof args.exp !== 'number' || !Number.isFinite(args.exp) || args.exp <= 0) {
      return { success: false }
    }
    const persisted =
      decodePersistedStoreState<{
        totalExp?: number
        totalTokens?: number
        log?: PetExpAddArgs[]
      }>(readSettings()[PET_EXP_SETTINGS_KEY]) ?? {}
    const totalExp = Math.round(((persisted.totalExp ?? 0) + args.exp) * 100) / 100
    const totalTokens = (persisted.totalTokens ?? 0) + (args.tokens > 0 ? args.tokens : 0)
    const log = [args, ...(Array.isArray(persisted.log) ? persisted.log : [])].slice(
      0,
      PET_EXP_LOG_LIMIT
    )
    await setSettingsValue(
      PET_EXP_SETTINGS_KEY,
      JSON.stringify({ state: { totalExp, totalTokens, log }, version: 0 })
    )
    safeSendMessagePackToAllWindows('pet:sync-event', { kind: 'exp' })
    return { success: true, totalExp }
  })
}
