export const OPENAI_UI_FONT_STACK =
  "'OpenAI Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei UI', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', sans-serif"

export const SYSTEM_UI_FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei UI', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', sans-serif"

export const SYSTEM_CODE_FONT_STACK =
  "ui-monospace, SFMono-Regular, Menlo, Monaco, 'Cascadia Code', Consolas, 'Liberation Mono', 'Courier New', monospace"

// 默认优先使用项目内置的 OpenAI Sans；用户已有的 uiFontFamily 仍会在运行时覆盖该值。
export const DEFAULT_UI_FONT_FAMILY = OPENAI_UI_FONT_STACK
export const DEFAULT_CODE_FONT_FAMILY = ''
export const DEFAULT_UI_FONT_SIZE = 16
export const DEFAULT_CODE_FONT_SIZE = 14
export const MIN_UI_FONT_SIZE = 12
export const MAX_UI_FONT_SIZE = 30
export const MIN_CODE_FONT_SIZE = 10
export const MAX_CODE_FONT_SIZE = 30
export const MIN_THEME_CONTRAST = 0
export const MAX_THEME_CONTRAST = 100
export const DEFAULT_THEME_CONTRAST_VALUE = 50

export type ThemeContrast = {
  light: number
  dark: number
}

export const DEFAULT_THEME_CONTRAST: ThemeContrast = {
  light: DEFAULT_THEME_CONTRAST_VALUE,
  dark: DEFAULT_THEME_CONTRAST_VALUE
}

export type FontPreset = {
  label: string
  value: string
}

export const UI_FONT_PRESETS: readonly FontPreset[] = [
  { label: 'OpenAI Sans (local)', value: OPENAI_UI_FONT_STACK },
  { label: 'System UI', value: SYSTEM_UI_FONT_STACK },
  {
    label: 'Segoe UI',
    value:
      "'Segoe UI', system-ui, -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif"
  },
  {
    label: 'Noto Sans',
    value: "'Noto Sans', 'PingFang SC', 'Microsoft YaHei UI', system-ui, sans-serif"
  },
  {
    label: 'Source Sans 3',
    value: "'Source Sans 3', system-ui, -apple-system, 'Segoe UI', sans-serif"
  }
]

export const CODE_FONT_PRESETS: readonly FontPreset[] = [
  { label: 'System monospace', value: SYSTEM_CODE_FONT_STACK },
  {
    label: 'Cascadia Code',
    value: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace"
  },
  {
    label: 'JetBrains Mono',
    value: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace"
  },
  { label: 'Fira Code', value: "'Fira Code', 'Cascadia Code', Consolas, monospace" },
  {
    label: 'SF Mono',
    value: "'SFMono-Regular', Menlo, Monaco, Consolas, monospace"
  }
]

function clampInteger(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

export function clampUiFontSize(value: number): number {
  return clampInteger(value, MIN_UI_FONT_SIZE, MAX_UI_FONT_SIZE, DEFAULT_UI_FONT_SIZE)
}

export function clampCodeFontSize(value: number): number {
  return clampInteger(value, MIN_CODE_FONT_SIZE, MAX_CODE_FONT_SIZE, DEFAULT_CODE_FONT_SIZE)
}

export function clampThemeContrast(value: number): number {
  return clampInteger(value, MIN_THEME_CONTRAST, MAX_THEME_CONTRAST, DEFAULT_THEME_CONTRAST_VALUE)
}

export function sanitizeThemeContrast(value: unknown): ThemeContrast {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_THEME_CONTRAST }
  }

  const contrast = value as Record<string, unknown>
  return {
    light: clampThemeContrast(
      typeof contrast.light === 'number' ? contrast.light : DEFAULT_THEME_CONTRAST.light
    ),
    dark: clampThemeContrast(
      typeof contrast.dark === 'number' ? contrast.dark : DEFAULT_THEME_CONTRAST.dark
    )
  }
}

export function resolveUiFontFamily(value: string): string {
  return value.trim() || SYSTEM_UI_FONT_STACK
}

export function resolveCodeFontFamily(value: string): string {
  return value.trim() || SYSTEM_CODE_FONT_STACK
}
