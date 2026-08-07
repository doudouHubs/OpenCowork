import type { ProviderConfig, PromptCacheProtocol } from '../api/types'
import { ipcClient } from '../ipc/ipc-client'
import {
  buildPromptCacheScopeIdentity,
  formatPromptCacheKey,
  hasPromptCacheScopeIdentity,
  type PromptCacheKeyScope
} from '../../../../shared/prompt-cache-key'

const PROMPT_CACHE_INSTALL_ID_CONFIG_KEY = 'opencowork-prompt-cache-install-id'
const OPENAI_PROMPT_CACHE_KEY_MAX_LENGTH = 64
export const DEFAULT_PROMPT_CACHE_PROTOCOL: PromptCacheProtocol = 'key-only'

let cachedInstallId: string | null = null
let installIdPromise: Promise<string> | null = null

export type WorkspacePromptCacheScope = PromptCacheKeyScope

function isUsableInstallId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 16
}

function createInstallId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `install-${Date.now()}-${Math.random().toString(36).slice(2)}`
  )
}

export function isPromptCacheProtocol(value: unknown): value is PromptCacheProtocol {
  return value === 'key-only' || value === 'gpt-5.6' || value === 'retention' || value === 'disabled'
}

/**
 * Resolve the declaration hierarchy once in the renderer. The native worker still validates
 * the value defensively, but it must not infer capabilities from a URL or model name.
 */
export function resolvePromptCacheProtocol(
  model?: {
    promptCacheProtocol?: PromptCacheProtocol
    enablePromptCache?: boolean
  } | null,
  provider?: {
    promptCacheProtocol?: PromptCacheProtocol
    enablePromptCache?: boolean
  } | null
): PromptCacheProtocol {
  if (model?.enablePromptCache === false || provider?.enablePromptCache === false) {
    return 'disabled'
  }

  const configured = model?.promptCacheProtocol ?? provider?.promptCacheProtocol
  return isPromptCacheProtocol(configured) ? configured : DEFAULT_PROMPT_CACHE_PROTOCOL
}

export function resolvePromptCacheProtocolForConfig(
  config: Pick<ProviderConfig, 'promptCacheProtocol' | 'enablePromptCache'>
): PromptCacheProtocol {
  return resolvePromptCacheProtocol(config)
}

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value)
  return toHex(await globalThis.crypto.subtle.digest('SHA-256', data))
}

export function clampOpenAIPromptCacheKey(value?: string | null): string | undefined {
  const trimmed = value?.trim()
  if (!trimmed) return undefined
  const chars = Array.from(trimmed)
  return chars.length <= OPENAI_PROMPT_CACHE_KEY_MAX_LENGTH
    ? trimmed
    : chars.slice(0, OPENAI_PROMPT_CACHE_KEY_MAX_LENGTH).join('')
}

async function ensurePromptCacheInstallId(): Promise<string> {
  if (cachedInstallId) return cachedInstallId
  if (installIdPromise) return installIdPromise

  installIdPromise = (async () => {
    const existing = await ipcClient.invoke('config:get', PROMPT_CACHE_INSTALL_ID_CONFIG_KEY)
    if (isUsableInstallId(existing)) {
      cachedInstallId = existing.trim()
      return cachedInstallId
    }

    const generated = createInstallId()
    cachedInstallId = generated
    await ipcClient.invoke('config:set', {
      key: PROMPT_CACHE_INSTALL_ID_CONFIG_KEY,
      value: generated
    })
    return generated
  })().finally(() => {
    installIdPromise = null
  })

  return installIdPromise
}

export async function buildWorkspacePromptCacheKey(
  scope: WorkspacePromptCacheScope = {}
): Promise<string> {
  const installId = await ensurePromptCacheInstallId()
  const installHash = (await sha256Hex(`install:${installId}`)).slice(0, 16)

  if (!hasPromptCacheScopeIdentity(scope)) {
    return formatPromptCacheKey(installHash)
  }

  const workspaceHash = (
    await sha256Hex(`workspace:${installId}\n${buildPromptCacheScopeIdentity(scope)}`)
  ).slice(0, 24)
  return formatPromptCacheKey(installHash, workspaceHash)
}

function hasPromptCacheKeyOverride(config: ProviderConfig): boolean {
  const override = config.requestOverrides?.body?.prompt_cache_key
  return typeof override === 'string' && override.trim().length > 0
}

export async function withWorkspacePromptCacheKey(
  config: ProviderConfig,
  scope: WorkspacePromptCacheScope = {}
): Promise<ProviderConfig> {
  const promptCacheProtocol = resolvePromptCacheProtocolForConfig(config)
  const shouldApplyWorkspaceKey =
    (config.type === 'openai-responses' || config.type === 'openai-chat') &&
    promptCacheProtocol !== 'disabled'

  if (!shouldApplyWorkspaceKey || hasPromptCacheKeyOverride(config)) {
    return config
  }

  const explicit = clampOpenAIPromptCacheKey(config.promptCacheKey)
  return {
    ...config,
    promptCacheKey:
      explicit ??
      (await buildWorkspacePromptCacheKey({
        ...scope,
        providerId: config.providerId,
        model: config.model
      }))
  }
}
