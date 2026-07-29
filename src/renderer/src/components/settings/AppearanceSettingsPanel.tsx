import { MoonStar, RotateCcw, SunMedium } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Slider } from '@renderer/components/ui/slider'
import {
  clampCodeFontSize,
  clampThemeContrast,
  clampUiFontSize,
  CODE_FONT_PRESETS,
  DEFAULT_CODE_FONT_FAMILY,
  DEFAULT_THEME_CONTRAST_VALUE,
  DEFAULT_UI_FONT_FAMILY,
  MAX_CODE_FONT_SIZE,
  MAX_THEME_CONTRAST,
  MAX_UI_FONT_SIZE,
  MIN_CODE_FONT_SIZE,
  MIN_THEME_CONTRAST,
  MIN_UI_FONT_SIZE,
  resolveCodeFontFamily,
  resolveUiFontFamily,
  UI_FONT_PRESETS,
  type FontPreset
} from '@renderer/lib/appearance-settings'
import type { AppThemeMode } from '@renderer/lib/theme-presets'
import { useSettingsStore } from '@renderer/stores/settings-store'

type FontFamilyFieldProps = {
  id: string
  label: string
  description: string
  placeholder: string
  value: string
  presets: readonly FontPreset[]
  defaultValue: string
  resolvePreviewFamily: (value: string) => string
  onChange: (value: string) => void
}

function FontFamilyField({
  id,
  label,
  description,
  placeholder,
  value,
  presets,
  defaultValue,
  resolvePreviewFamily,
  onChange
}: FontFamilyFieldProps): React.JSX.Element {
  const { t } = useTranslation('settings')

  const normalizeValue = (rawValue: string): void => {
    const normalized = rawValue.trim()
    if (normalized !== value) onChange(normalized)
  }

  return (
    <div className="grid gap-3 px-4 py-4 md:grid-cols-[minmax(0,1fr)_minmax(18rem,1.25fr)] md:items-center">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {label}
        </label>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <Input
          id={id}
          list={`${id}-presets`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={(event) => normalizeValue(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
          placeholder={placeholder}
          className="min-w-0 font-mono text-xs"
          style={{ fontFamily: resolvePreviewFamily(value) }}
          spellCheck={false}
        />
        <datalist id={`${id}-presets`}>
          {presets.map((preset) => (
            <option key={preset.label} value={preset.value} label={preset.label} />
          ))}
        </datalist>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-9 shrink-0 gap-1.5 px-2.5 text-xs"
          disabled={value === defaultValue}
          onClick={() => {
            onChange(defaultValue)
          }}
          title={t('general.appearance.reset')}
        >
          <RotateCcw className="size-3.5" />
          <span className="hidden sm:inline">{t('general.appearance.reset')}</span>
        </Button>
      </div>
    </div>
  )
}

type FontSizeFieldProps = {
  id: string
  label: string
  description: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}

function FontSizeField({
  id,
  label,
  description,
  value,
  min,
  max,
  onChange
}: FontSizeFieldProps): React.JSX.Element {
  return (
    <div className="grid gap-3 px-4 py-4 md:grid-cols-[minmax(0,1fr)_minmax(18rem,1.25fr)] md:items-center">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {label}
        </label>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(8rem,1fr)_4.5rem] items-center gap-3">
        <Slider
          id={id}
          value={[value]}
          onValueChange={([next]) => onChange(next)}
          min={min}
          max={max}
          step={1}
          aria-label={label}
        />
        <div className="relative">
          <Input
            type="number"
            min={min}
            max={max}
            value={value}
            onChange={(event) => {
              const next = Number.parseInt(event.target.value, 10)
              if (Number.isFinite(next)) onChange(next)
            }}
            className="h-8 pr-7 text-right text-xs tabular-nums"
            aria-label={label}
          />
          <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-[10px] text-muted-foreground">
            px
          </span>
        </div>
      </div>
    </div>
  )
}

const CONTRAST_MODES = [
  { mode: 'light', icon: SunMedium, labelKey: 'general.appearance.lightContrast' },
  { mode: 'dark', icon: MoonStar, labelKey: 'general.appearance.darkContrast' }
] as const

export function AppearanceSettingsPanel(): React.JSX.Element {
  const { t } = useTranslation('settings')
  const settings = useSettingsStore()

  const updateContrast = (mode: AppThemeMode, value: number): void => {
    settings.updateSettings({
      themeContrast: {
        ...settings.themeContrast,
        [mode]: clampThemeContrast(value)
      }
    })
  }

  return (
    <section className="space-y-5">
      <div>
        <div className="text-sm font-medium text-foreground">{t('general.appearance.title')}</div>
        <p className="text-xs text-muted-foreground">{t('general.appearance.subtitle')}</p>
      </div>

      <div className="space-y-2">
        <div>
          <label htmlFor="appearance-background" className="text-xs font-medium">
            {t('general.appearance.background')}
          </label>
          <p className="text-xs text-muted-foreground">{t('general.appearance.backgroundDesc')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="appearance-background-color"
            type="color"
            value={settings.backgroundColor || '#ffffff'}
            onChange={(event) => settings.updateSettings({ backgroundColor: event.target.value })}
            className="h-8 w-12 cursor-pointer p-1"
            aria-label={t('general.appearance.background')}
          />
          <Input
            id="appearance-background"
            type="text"
            value={settings.backgroundColor}
            onChange={(event) =>
              settings.updateSettings({ backgroundColor: event.target.value.trim() })
            }
            placeholder={t('general.appearance.backgroundPlaceholder')}
            className="max-w-48 text-xs"
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            disabled={!settings.backgroundColor}
            onClick={() => settings.updateSettings({ backgroundColor: '' })}
          >
            <RotateCcw className="size-3.5" />
            {t('general.appearance.reset')}
          </Button>
        </div>
      </div>

      <div className="space-y-3">
        <div>
          <div className="text-sm font-medium text-foreground">
            {t('general.appearance.typography')}
          </div>
          <p className="text-xs text-muted-foreground">{t('general.appearance.typographyDesc')}</p>
        </div>
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card/40">
          <FontFamilyField
            id="appearance-ui-font"
            label={t('general.appearance.uiFont')}
            description={t('general.appearance.uiFontDesc')}
            placeholder={t('general.appearance.uiFontPlaceholder')}
            value={settings.uiFontFamily}
            presets={UI_FONT_PRESETS}
            defaultValue={DEFAULT_UI_FONT_FAMILY}
            resolvePreviewFamily={resolveUiFontFamily}
            onChange={(uiFontFamily) => settings.updateSettings({ uiFontFamily })}
          />
          <FontSizeField
            id="appearance-ui-font-size"
            label={t('general.appearance.uiFontSize')}
            description={t('general.appearance.uiFontSizeDesc')}
            value={settings.uiFontSize}
            min={MIN_UI_FONT_SIZE}
            max={MAX_UI_FONT_SIZE}
            onChange={(uiFontSize) =>
              settings.updateSettings({ uiFontSize: clampUiFontSize(uiFontSize) })
            }
          />
          <FontFamilyField
            id="appearance-code-font"
            label={t('general.appearance.codeFont')}
            description={t('general.appearance.codeFontDesc')}
            placeholder={t('general.appearance.codeFontPlaceholder')}
            value={settings.codeFontFamily}
            presets={CODE_FONT_PRESETS}
            defaultValue={DEFAULT_CODE_FONT_FAMILY}
            resolvePreviewFamily={resolveCodeFontFamily}
            onChange={(codeFontFamily) => settings.updateSettings({ codeFontFamily })}
          />
          <FontSizeField
            id="appearance-code-font-size"
            label={t('general.appearance.codeFontSize')}
            description={t('general.appearance.codeFontSizeDesc')}
            value={settings.codeFontSize}
            min={MIN_CODE_FONT_SIZE}
            max={MAX_CODE_FONT_SIZE}
            onChange={(codeFontSize) =>
              settings.updateSettings({ codeFontSize: clampCodeFontSize(codeFontSize) })
            }
          />
        </div>
      </div>

      <div className="space-y-3">
        <div>
          <div className="text-sm font-medium text-foreground">
            {t('general.appearance.contrast')}
          </div>
          <p className="text-xs text-muted-foreground">
            {t('general.appearance.contrastDesc', {
              value: DEFAULT_THEME_CONTRAST_VALUE
            })}
          </p>
        </div>
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card/40">
          {CONTRAST_MODES.map(({ mode, icon: Icon, labelKey }) => {
            const label = t(labelKey)
            const value = settings.themeContrast[mode]
            return (
              <div
                key={mode}
                className="grid gap-3 px-4 py-4 md:grid-cols-[minmax(0,1fr)_minmax(18rem,1.25fr)] md:items-center"
              >
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Icon className="size-4 text-muted-foreground" />
                  <span>{label}</span>
                </div>
                <div className="grid min-w-0 grid-cols-[minmax(8rem,1fr)_4rem] items-center gap-3">
                  <Slider
                    value={[value]}
                    onValueChange={([next]) => updateContrast(mode, next)}
                    min={MIN_THEME_CONTRAST}
                    max={MAX_THEME_CONTRAST}
                    step={1}
                    aria-label={label}
                  />
                  <Input
                    type="number"
                    min={MIN_THEME_CONTRAST}
                    max={MAX_THEME_CONTRAST}
                    value={value}
                    onChange={(event) => {
                      const next = Number.parseInt(event.target.value, 10)
                      if (Number.isFinite(next)) updateContrast(mode, next)
                    }}
                    className="h-8 text-right text-xs tabular-nums"
                    aria-label={label}
                  />
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
