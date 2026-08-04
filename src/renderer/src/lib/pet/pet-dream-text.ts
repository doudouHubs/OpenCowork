export const PET_DREAM_SLEEP_TALK_MAX_LENGTH = 120

/**
 * 按 Unicode code point 计数，避免 emoji 等代理对被 String.length 错算成两个字符。
 * 生成结果校验和气泡阅读时长必须共用该口径，否则边界值会出现前后不一致。
 */
export function countPetDreamCharacters(text: string): number {
  return Array.from(text).length
}
