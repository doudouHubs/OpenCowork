import { useEffect, useState } from 'react'
import {
  DEFAULT_PET_ATLAS,
  getPetAtlasRevision,
  resolvePetSkinAtlas,
  type ResolvedPetAtlas
} from '@renderer/lib/pet/pet-atlas-runtime'
import { usePetSkinStore } from '@renderer/stores/pet-skin-store'

/** 返回 null 表示自定义 atlas 尚未加载完成，此时不能闪回默认角色。 */
export function usePetAtlas(disableSkin = false): ResolvedPetAtlas | null {
  const skins = usePetSkinStore((state) => state.skins)
  const activeSkinId = usePetSkinStore((state) => state.activeSkinId)
  const scanning = usePetSkinStore((state) => state.scanning)
  const petsDir = usePetSkinStore((state) => state.petsDir)
  const [resolved, setResolved] = useState<ResolvedPetAtlas | null>(null)
  const [hydrated, setHydrated] = useState(usePetSkinStore.persist.hasHydrated())

  useEffect(() => {
    if (usePetSkinStore.getState().petsDir === null) void usePetSkinStore.getState().scan()
  }, [])

  useEffect(() => {
    if (usePetSkinStore.persist.hasHydrated()) {
      setHydrated(true)
      return
    }
    return usePetSkinStore.persist.onFinishHydration(() => setHydrated(true))
  }, [])

  useEffect(() => {
    if (disableSkin || !activeSkinId) {
      setResolved(null)
      return
    }
    const skin = skins.find((entry) => entry.id === activeSkinId)
    if (!skin) {
      setResolved(null)
      return
    }
    let disposed = false
    void resolvePetSkinAtlas(skin).then((atlas) => {
      if (!disposed) setResolved(atlas)
    })
    return () => {
      disposed = true
    }
  }, [activeSkinId, disableSkin, skins])

  if (!hydrated) return null
  if (disableSkin || !activeSkinId) return DEFAULT_PET_ATLAS
  const activeSkin = skins.find((entry) => entry.id === activeSkinId)
  if (!activeSkin) {
    // 初次扫描期间保持透明等待；稳定扫描后若目录内容损坏，则显示默认形象但保留用户选择以便修复后恢复。
    return scanning || petsDir === null ? null : DEFAULT_PET_ATLAS
  }
  const expectedKey = `skin:${activeSkin.id}:${getPetAtlasRevision(activeSkin.manifest)}`
  return resolved?.key === expectedKey ? resolved : null
}
