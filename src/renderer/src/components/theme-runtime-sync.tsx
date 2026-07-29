import { useEffect } from 'react'
import { useTheme } from 'next-themes'
import { applyThemePresetCssVars, resolveAppThemeMode } from '@renderer/lib/theme-presets'
import { useSettingsStore } from '@renderer/stores/settings-store'

export function ThemeRuntimeSync(): null {
  const theme = useSettingsStore((state) => state.theme)
  const backgroundColor = useSettingsStore((state) => state.backgroundColor)
  const uiFontFamily = useSettingsStore((state) => state.uiFontFamily)
  const uiFontSize = useSettingsStore((state) => state.uiFontSize)
  const codeFontFamily = useSettingsStore((state) => state.codeFontFamily)
  const codeFontSize = useSettingsStore((state) => state.codeFontSize)
  const themeContrast = useSettingsStore((state) => state.themeContrast)
  const animationsEnabled = useSettingsStore((state) => state.animationsEnabled)
  const themePreset = useSettingsStore((state) => state.themePreset)
  const { theme: activeTheme, resolvedTheme, setTheme } = useTheme()

  useEffect(() => {
    if (theme !== activeTheme) {
      setTheme(theme)
    }
  }, [activeTheme, setTheme, theme])

  useEffect(() => {
    const root = document.documentElement
    const resolvedMode = resolveAppThemeMode(resolvedTheme)

    applyThemePresetCssVars(root, themePreset, resolvedMode, themeContrast[resolvedMode])
    root.dataset.themePreset = themePreset

    if (backgroundColor && backgroundColor.trim()) {
      root.style.setProperty('--app-background', backgroundColor.trim())
    } else {
      root.style.removeProperty('--app-background')
    }

    if (uiFontFamily.trim()) {
      root.style.setProperty('--app-ui-font-family', uiFontFamily.trim())
    } else {
      root.style.removeProperty('--app-ui-font-family')
    }

    if (codeFontFamily.trim()) {
      root.style.setProperty('--app-code-font-family', codeFontFamily.trim())
    } else {
      root.style.removeProperty('--app-code-font-family')
    }

    root.style.setProperty('--app-ui-font-size', `${uiFontSize}px`)
    root.style.setProperty('--app-code-font-size', `${codeFontSize}px`)

    root.dataset.animations = animationsEnabled ? 'enabled' : 'disabled'
  }, [
    animationsEnabled,
    backgroundColor,
    codeFontFamily,
    codeFontSize,
    resolvedTheme,
    themeContrast,
    themePreset,
    uiFontFamily,
    uiFontSize
  ])

  return null
}
