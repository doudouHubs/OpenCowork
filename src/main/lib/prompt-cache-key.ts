import { app } from 'electron'
import { createHash, randomUUID } from 'crypto'
import { getConfigValue, setConfigValue } from '../ipc/secure-key-store'
import {
  buildPromptCacheScopeIdentity,
  formatPromptCacheKey,
  hasPromptCacheScopeIdentity,
  type PromptCacheKeyScope
} from '../../shared/prompt-cache-key'

const PROMPT_CACHE_INSTALL_ID_CONFIG_KEY = 'opencowork-prompt-cache-install-id'

let cachedInstallId: string | null = null
let installIdPromise: Promise<string> | null = null

function isUsableInstallId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 16
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function getDeterministicFallbackInstallId(): string {
  // native worker 不可用时不能让 Cron 请求失败；用户数据目录在同一安装中稳定，
  // 可作为持久化配置读取失败时的确定性兜底，避免使用每次重启都会变化的随机 key。
  let stablePath = process.env.LOCALAPPDATA || process.cwd()
  try {
    stablePath = app.getPath('userData')
  } catch {
    // Electron 尚未 ready 时保留进程环境兜底，不阻塞后台任务启动。
  }
  return `fallback-${sha256Hex(`user-data:${stablePath}`).slice(0, 32)}`
}

async function ensurePromptCacheInstallId(): Promise<string> {
  if (cachedInstallId) return cachedInstallId
  if (installIdPromise) return installIdPromise

  installIdPromise = (async () => {
    try {
      const existing = await getConfigValue(PROMPT_CACHE_INSTALL_ID_CONFIG_KEY)
      if (isUsableInstallId(existing)) {
        cachedInstallId = existing.trim()
        return cachedInstallId
      }

      const generated = randomUUID()
      const result = await setConfigValue(PROMPT_CACHE_INSTALL_ID_CONFIG_KEY, generated)
      if (result.success) {
        cachedInstallId = generated
        return cachedInstallId
      }
    } catch (error) {
      console.warn('[PromptCache] Failed to load persistent install id for Cron:', error)
    }

    cachedInstallId = getDeterministicFallbackInstallId()
    return cachedInstallId
  })().finally(() => {
    installIdPromise = null
  })

  return installIdPromise
}

export async function buildMainPromptCacheKey(scope: PromptCacheKeyScope): Promise<string> {
  const installId = await ensurePromptCacheInstallId()
  const installHash = sha256Hex(`install:${installId}`).slice(0, 16)
  if (!hasPromptCacheScopeIdentity(scope)) {
    return formatPromptCacheKey(installHash)
  }

  const workspaceHash = sha256Hex(
    `workspace:${installId}\n${buildPromptCacheScopeIdentity(scope)}`
  ).slice(0, 24)
  return formatPromptCacheKey(installHash, workspaceHash)
}
