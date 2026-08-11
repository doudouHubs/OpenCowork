import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import { PetOverviewTab } from './pet/PetOverviewTab'
import { PetStatsTab } from './pet/PetStatsTab'
import { PetStudioTab } from './pet/PetStudioTab'
import { PetSkinsTab } from './pet/PetSkinsTab'
import { PetMemoryTab } from './pet/PetMemoryTab'
import { PetAgentTab } from './pet/PetAgentTab'
import { PetSleepTab } from './pet/PetSleepTab'
import { PetDreamHistory } from './pet/PetDreamHistory'

const PET_TABS = [
  'overview',
  'stats',
  'studio',
  'skins',
  'memory',
  'agent',
  'sleep',
  'dream-history'
] as const
type PetTab = (typeof PET_TABS)[number]

export function PetPanel(): React.JSX.Element {
  const { t } = useTranslation('pet')
  const [tab, setTab] = useState<PetTab>('overview')

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {PET_TABS.map((id) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant={tab === id ? 'default' : 'outline'}
            className="h-8 text-xs"
            onClick={() => setTab(id)}
          >
            {t(`tabs.${id}`)}
          </Button>
        ))}
      </div>

      {/* 各页签保持挂载，让进行中的生成任务不因切换页签中断；形象工坊和历史梦境使用更宽的设置画布，其余页签保持窄栏布局。 */}
      <div className={tab === 'overview' ? 'max-w-2xl' : 'hidden'}>
        <PetOverviewTab />
      </div>
      <div className={tab === 'stats' ? 'max-w-2xl' : 'hidden'}>
        <PetStatsTab />
      </div>
      <div className={tab === 'studio' ? '' : 'hidden'}>
        <PetStudioTab />
      </div>
      <div className={tab === 'skins' ? 'max-w-2xl' : 'hidden'}>
        <PetSkinsTab />
      </div>
      <div className={tab === 'memory' ? 'max-w-2xl' : 'hidden'}>
        <PetMemoryTab />
      </div>
      <div className={tab === 'agent' ? 'max-w-2xl' : 'hidden'}>
        <PetAgentTab />
      </div>
      <div className={tab === 'sleep' ? 'max-w-2xl' : 'hidden'}>
        <PetSleepTab />
      </div>
      <div className={tab === 'dream-history' ? '' : 'hidden'}>
        <PetDreamHistory />
      </div>
    </div>
  )
}
