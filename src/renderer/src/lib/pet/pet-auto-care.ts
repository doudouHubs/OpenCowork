export type PetCareAction = 'feed' | 'bathe' | 'soak' | 'play'

export interface PetCareStatus {
  hunger: number
  cleanliness: number
  mood: number
}

interface PetNeed {
  value: number
  actions: PetCareAction[]
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1))
    const current = result[index]
    result[index] = result[target]
    result[target] = current
  }
  return result
}

/**
 * 先按当前数值处理最紧急的需求，再随机排列同功效动作。这里只决定尝试顺序，
 * 金币、等级和忙闲等规则仍由 pet-store 的既有动作校验，避免出现第二套养成规则。
 */
export function getAutoCareActionOrder(
  status: PetCareStatus,
  threshold: number,
  random: () => number = Math.random
): PetCareAction[] {
  const needs: PetNeed[] = [
    { value: status.hunger, actions: ['feed'] },
    { value: status.cleanliness, actions: ['bathe', 'soak'] },
    { value: status.mood, actions: ['play', 'soak'] }
  ]

  needs.sort((left, right) => left.value - right.value)

  // 一个动作可能同时改善多项属性；去重可避免同一轮因相同限制重复失败。
  const seen = new Set<PetCareAction>()
  const order: PetCareAction[] = []
  for (const need of needs) {
    if (need.value >= threshold) continue
    for (const action of shuffled(need.actions, random)) {
      if (seen.has(action)) continue
      seen.add(action)
      order.push(action)
    }
  }
  return order
}
