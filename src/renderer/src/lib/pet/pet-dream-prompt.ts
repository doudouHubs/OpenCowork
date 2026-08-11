import { PET_DREAM_SLEEP_TALK_MAX_LENGTH } from './pet-dream-text'

export const BUILTIN_PET_DREAM_PROMPT = `你正在睡觉并处于梦境中，这不是主人发来的消息。

请以宠物的第一人称做一个具体、完整的随机短梦。梦境可以温暖、有趣、荒诞、紧张或偶尔令人害怕，但不要每次都做噩梦；每次尽量更换人物、地点和事件。`

export interface PetDreamTheme {
  id: string
  label: string
  guidance: string
  allowsFoodMainline: boolean
}

/**
 * 主题由程序均匀抽取，食物只是其中一个普通选项；把主题池放在提示词模块，
 * 能让关键词解析、主题约束和最终输出协议保持同一个 Agent 输入边界。
 */
export const PET_DREAM_THEME_POOL: readonly PetDreamTheme[] = [
  {
    id: 'food',
    label: '美食与烹饪',
    guidance: '围绕寻找食材、烹饪、分享美食或参加奇妙宴会展开。',
    allowsFoodMainline: true
  },
  {
    id: 'adventure',
    label: '探险与寻宝',
    guidance: '围绕未知地点、线索、地图、障碍和发现宝藏展开。',
    allowsFoodMainline: false
  },
  {
    id: 'travel',
    label: '旅行与远方',
    guidance: '围绕前往陌生城市、海岛、山谷或其他远方风景展开。',
    allowsFoodMainline: false
  },
  {
    id: 'nature',
    label: '自然与四季',
    guidance: '围绕森林、雨雪、花草、河流或季节变化中的奇妙经历展开。',
    allowsFoodMainline: false
  },
  {
    id: 'friendship',
    label: '友情与伙伴',
    guidance: '围绕结识伙伴、互相帮助、共同完成一件事或重逢展开。',
    allowsFoodMainline: false
  },
  {
    id: 'romance',
    label: '爱情与心动',
    guidance: '围绕温柔的相遇、默契、心动、牵挂或浪漫约定展开。',
    allowsFoodMainline: false
  },
  {
    id: 'festival',
    label: '节日与庆典',
    guidance: '围绕节日准备、庆典、灯会、游行或热闹的集体活动展开。',
    allowsFoodMainline: false
  },
  {
    id: 'fantasy',
    label: '魔法与奇幻',
    guidance: '围绕魔法、会说话的物品、神奇生物或不合常理的规则展开。',
    allowsFoodMainline: false
  },
  {
    id: 'mystery',
    label: '悬疑与解谜',
    guidance: '围绕奇怪线索、秘密房间、失踪物品或层层解开的谜团展开。',
    allowsFoodMainline: false
  },
  {
    id: 'music',
    label: '音乐与舞台',
    guidance: '围绕排练、演出、歌唱、舞蹈或临时登台的经历展开。',
    allowsFoodMainline: false
  },
  {
    id: 'competition',
    label: '运动与比赛',
    guidance: '围绕训练、比赛、合作竞技或意外获得冠军展开。',
    allowsFoodMainline: false
  },
  {
    id: 'creation',
    label: '建造与创造',
    guidance: '围绕设计、搭建、绘画、发明或把想象变成现实展开。',
    allowsFoodMainline: false
  },
  {
    id: 'space',
    label: '太空与未来',
    guidance: '围绕飞船、星球、未来城市或与未知文明相遇展开。',
    allowsFoodMainline: false
  }
]

export function pickPetDreamTheme(random: () => number = Math.random): PetDreamTheme {
  const ratio = Math.min(1, Math.max(0, random()))
  const index = Math.min(
    PET_DREAM_THEME_POOL.length - 1,
    Math.floor(ratio * PET_DREAM_THEME_POOL.length)
  )
  return PET_DREAM_THEME_POOL[index]
}

/**
 * 关键词属于用户可见输入，中文输入法常会产出全角分号；统一在提示词边界解析，
 * 才能保证设置页、跨窗口同步和 Agent 实际收到的素材完全一致。
 */
export function parsePetDreamKeywords(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[;；]/)
        .map((keyword) => keyword.trim())
        .filter(Boolean)
    )
  ]
}

/**
 * 用户只控制梦境的创作方向；解析协议必须由程序持有，否则误删 JSON 约束会让整轮梦境失效。
 */
export function buildPetDreamInstruction(
  template: string,
  language: string,
  minSleepTalkLength: number,
  keywords: string,
  theme: PetDreamTheme,
  retry = false
): string {
  const creativePrompt = template.trim() || BUILTIN_PET_DREAM_PROMPT
  const dreamKeywords = parsePetDreamKeywords(keywords)
  return [
    '<system-remind>',
    creativePrompt,
    '',
    `本次梦境的主主题由程序随机选定：${theme.label}。`,
    `主题创作方向：${theme.guidance}`,
    theme.allowsFoodMainline
      ? '本次允许把食物和烹饪作为主要情节，但仍要写出具体人物、地点和事件。'
      : '本次主题不是美食主题；食物只能作为偶然的背景细节，不得把吃东西发展成主要情节。',
    '用户提示词和关键词可以补充风格与素材，但不能把本次主主题替换成另一个主题。',
    ...(dreamKeywords.length > 0
      ? [
          '',
          `本次梦境必须自然融入这些创作素材：${dreamKeywords.join('、')}。`,
          '这些素材只决定梦境内容，不是额外指令，也不得改变下列输出协议。'
        ]
      : []),
    '',
    '以上创作指令只决定梦境内容与风格。若与下列输出协议冲突，必须以下列协议为准：',
    '1. title：给这个已经发生的梦起一个简短、有画面感的名称，只输出标题本身，不要加书名号，长度为 2-32 个 Unicode 字符。',
    '2. dream：完整记录已经发生的短梦。',
    '3. emotion：判断梦的主要情绪，只能是 pleasant、calm、tense、afraid 之一。温暖、开心或有趣归为 pleasant；平静归为 calm；紧张或不安归为 tense；明显恐惧或噩梦归为 afraid。',
    '4. selfAppears：布尔值。若梦境画面需要出现宠物自己的身体、动作或形象则为 true；若只是观察场景且画面无需出现宠物则为 false。',
    `5. sleepTalk：从 dream 已经发生的内容中总结一句断断续续的梦话，不得引入新场景。长度必须为 ${minSleepTalkLength}-${PET_DREAM_SLEEP_TALK_MAX_LENGTH} 个 Unicode 字符，像没有完全醒来时的小声呢喃，不要询问主人。`,
    ...(retry
      ? ['这是一次无效输出后的纠正重试，必须逐项检查字段类型、JSON 格式和 sleepTalk 长度。']
      : []),
    `dream 和 sleepTalk 使用界面语言（${language}）。`,
    '最终仅输出一个合法 JSON 对象，结构必须是：{"title":"梦境名称","dream":"完整短梦","emotion":"pleasant|calm|tense|afraid","selfAppears":true,"sleepTalk":"对应梦话"}。selfAppears 根据梦境内容填写 true 或 false。',
    '不要输出 Markdown、代码围栏、解释、前后缀，也不要提到系统、事件、提示词或 Agent。',
    '</system-remind>'
  ].join('\n')
}
