import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ImageOff,
  Loader2,
  Moon,
  RefreshCw
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@renderer/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { filePathToMediaUrl } from '@renderer/lib/local-media-url'
import { listPetDreamHistoryPage } from '@renderer/lib/pet/pet-dream-history'
import { ipcClient } from '@renderer/lib/ipc/ipc-client'
import {
  PET_DREAM_HISTORY_PAGE_SIZE,
  type PetDreamHistoryPage,
  type PetDreamHistoryRecord
} from '../../../../../shared/pet-dream-history'

type LoadedDreamPages = Record<number, PetDreamHistoryRecord[]>
type PageNumber = number | 'ellipsis'

function formatDreamDate(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(timestamp))
}

function getNextContiguousPage(pages: LoadedDreamPages): number {
  let nextPage = 1
  while (Object.prototype.hasOwnProperty.call(pages, nextPage)) nextPage += 1
  return nextPage
}

function buildPageNumbers(totalPages: number, currentPage: number): PageNumber[] {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, index) => index + 1)

  const pages: PageNumber[] = [1]
  const start = Math.max(2, Math.min(currentPage - 1, totalPages - 3))
  const end = Math.min(totalPages - 1, Math.max(currentPage + 1, 4))
  if (start > 2) pages.push('ellipsis')
  for (let page = start; page <= end; page += 1) pages.push(page)
  if (end < totalPages - 1) pages.push('ellipsis')
  pages.push(totalPages)
  return pages
}

export function PetDreamHistory(): React.JSX.Element {
  const { t } = useTranslation('pet')
  const [loadedPages, setLoadedPages] = useState<LoadedDreamPages>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [totalPages, setTotalPages] = useState(0)
  const [activePage, setActivePage] = useState(1)
  const [loadingInitial, setLoadingInitial] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pageError, setPageError] = useState<string | null>(null)
  const loadedPagesRef = useRef<LoadedDreamPages>({})
  const pendingPagesRef = useRef(new Map<number, Promise<PetDreamHistoryPage | null>>())
  const requestGenerationRef = useRef(0)
  const listRef = useRef<HTMLDivElement>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)
  const pageAnchorsRef = useRef(new Map<number, HTMLDivElement>())

  const records = useMemo(
    () =>
      Object.keys(loadedPages)
        .map(Number)
        .sort((left, right) => left - right)
        .flatMap((page) => loadedPages[page] ?? []),
    [loadedPages]
  )
  const loadedPageNumbers = useMemo(
    () =>
      Object.keys(loadedPages)
        .map(Number)
        .sort((left, right) => left - right),
    [loadedPages]
  )
  const selected = useMemo(
    () => records.find((record) => record.id === selectedId) ?? records[0] ?? null,
    [records, selectedId]
  )
  const pageNumbers = useMemo(
    () => buildPageNumbers(totalPages, activePage),
    [activePage, totalPages]
  )

  // 无限滚动和底部分页共用同一个请求缓存，避免两个入口分别维护列表而产生重复记录。
  const loadPage = useCallback(
    (targetPage: number, replace = false): Promise<PetDreamHistoryPage | null> => {
      const existingRequest = pendingPagesRef.current.get(targetPage)
      if (existingRequest) return existingRequest

      const request = (async (): Promise<PetDreamHistoryPage | null> => {
        const generation = requestGenerationRef.current
        if (replace) {
          setLoadingInitial(true)
          setError(null)
        } else {
          setLoadingMore(true)
          setPageError(null)
        }

        try {
          const result = await listPetDreamHistoryPage({
            page: targetPage,
            pageSize: PET_DREAM_HISTORY_PAGE_SIZE
          })
          if (generation !== requestGenerationRef.current) return null
          setTotalPages(result.totalPages)
          setLoadedPages((current) => {
            const next = replace
              ? { [targetPage]: result.records }
              : { ...current, [targetPage]: result.records }
            loadedPagesRef.current = next
            return next
          })
          if (replace) {
            setSelectedId(result.records[0]?.id ?? null)
            setActivePage(1)
          }
          return result
        } catch (loadError) {
          if (generation !== requestGenerationRef.current) return null
          const message = loadError instanceof Error ? loadError.message : String(loadError)
          if (replace) setError(message)
          else setPageError(message)
          return null
        } finally {
          if (generation === requestGenerationRef.current) {
            if (replace) setLoadingInitial(false)
            else setLoadingMore(false)
          }
        }
      })()

      pendingPagesRef.current.set(targetPage, request)
      void request.then(
        () => {
          if (pendingPagesRef.current.get(targetPage) === request) {
            pendingPagesRef.current.delete(targetPage)
          }
        },
        () => {
          if (pendingPagesRef.current.get(targetPage) === request) {
            pendingPagesRef.current.delete(targetPage)
          }
        }
      )
      return request
    },
    []
  )

  const refresh = useCallback(async (): Promise<void> => {
    // 刷新会使旧页码失效；代数标记阻止尚未返回的旧请求覆盖最新列表。
    requestGenerationRef.current += 1
    pendingPagesRef.current.clear()
    const emptyPages: LoadedDreamPages = {}
    loadedPagesRef.current = emptyPages
    setLoadedPages(emptyPages)
    setSelectedId(null)
    setActivePage(1)
    setTotalPages(0)
    setPageError(null)
    await loadPage(1, true)
    listRef.current?.scrollTo({ top: 0 })
  }, [loadPage])

  const loadNextPage = useCallback(async (): Promise<void> => {
    const nextPage = getNextContiguousPage(loadedPagesRef.current)
    if (totalPages <= 0 || nextPage > totalPages) return
    await loadPage(nextPage)
  }, [loadPage, totalPages])

  const scrollToPage = useCallback((page: number): void => {
    setActivePage(page)
    requestAnimationFrame(() => {
      const anchor = pageAnchorsRef.current.get(page)
      if (anchor) {
        anchor.scrollIntoView({ block: 'start' })
        return
      }
      window.setTimeout(
        () => pageAnchorsRef.current.get(page)?.scrollIntoView({ block: 'start' }),
        0
      )
    })
  }, [])

  const loadThroughPage = useCallback(
    async (targetPage: number): Promise<void> => {
      const safeTargetPage = Math.min(Math.max(1, targetPage), totalPages)
      if (safeTargetPage <= 0) return

      for (
        let page = getNextContiguousPage(loadedPagesRef.current);
        page <= safeTargetPage;
        page += 1
      ) {
        const result = await loadPage(page)
        if (!result) return
      }
      scrollToPage(safeTargetPage)
    },
    [loadPage, scrollToPage, totalPages]
  )

  useEffect(() => {
    void refresh()
    return ipcClient.on('pet:sync-event', (payload) => {
      if ((payload as { kind?: string } | null)?.kind === 'dream-record') {
        void refresh()
      }
    })
  }, [refresh])

  useEffect(() => {
    const root = listRef.current
    const sentinel = sentinelRef.current
    if (!root || !sentinel) return

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void loadNextPage()
      },
      { root, rootMargin: '160px 0px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [loadNextPage, loadedPageNumbers.length])

  useEffect(() => {
    const root = listRef.current
    if (!root || pageAnchorsRef.current.size === 0) return

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((left, right) => right.intersectionRatio - left.intersectionRatio)
        const page = Number(visible[0]?.target.getAttribute('data-page'))
        if (Number.isFinite(page) && page > 0) setActivePage(page)
      },
      { root, rootMargin: '-10% 0px -70% 0px', threshold: [0.1, 0.5, 1] }
    )
    for (const anchor of pageAnchorsRef.current.values()) observer.observe(anchor)
    return () => observer.disconnect()
  }, [loadedPageNumbers.length])

  const openImage = (): void => {
    if (!selected?.imagePath) return
    void ipcClient.invoke('shell:openPath', selected.imagePath).catch((openError) => {
      toast.error(openError instanceof Error ? openError.message : String(openError))
    })
  }

  return (
    <section className="space-y-3 rounded-lg border border-border/60 bg-muted/30 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Moon className="size-4 text-indigo-400" />
            <p className="text-sm font-medium">{t('sleep.history.title')}</p>
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
            {t('sleep.history.desc')}
          </p>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7 shrink-0"
          aria-label={t('sleep.history.refresh')}
          title={t('sleep.history.refresh')}
          onClick={() => void refresh()}
          disabled={loadingInitial}
        >
          <RefreshCw className={`size-3.5 ${loadingInitial ? 'animate-spin' : ''}`} />
        </Button>
      </div>

      {loadingInitial && records.length === 0 ? (
        <div className="flex items-center justify-center rounded-md border border-dashed border-border/70 px-3 py-8 text-xs text-muted-foreground">
          {t('sleep.history.loading')}
        </div>
      ) : error && records.length === 0 ? (
        <div className="space-y-2 rounded-md border border-dashed border-red-400/40 bg-red-400/5 px-3 py-4 text-xs text-muted-foreground">
          <p>{t('sleep.history.loadFailed')}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void refresh()}>
            {t('sleep.history.retry')}
          </Button>
        </div>
      ) : records.length === 0 ? (
        <div className="flex items-center justify-center rounded-md border border-dashed border-border/70 px-3 py-8 text-xs text-muted-foreground">
          {t('sleep.history.empty')}
        </div>
      ) : (
        <div className="grid items-stretch gap-3 md:grid-cols-[minmax(180px,0.38fr)_minmax(0,1fr)]">
          {/* 两侧共享固定视口高度；详情内容在右栏内部滚动，避免把分页栏和左栏撑成不同高度。 */}
          <div className="flex h-[min(34rem,65vh)] min-h-[18rem] min-w-0 flex-col overflow-hidden rounded-md border border-border/60 bg-background/30">
            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
              {loadedPageNumbers.map((page) => (
                <div
                  key={page}
                  ref={(element) => {
                    if (element) pageAnchorsRef.current.set(page, element)
                    else pageAnchorsRef.current.delete(page)
                  }}
                  data-page={page}
                  className="space-y-1"
                >
                  {(loadedPages[page] ?? []).map((record) => (
                    <Tooltip key={record.id}>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={() => setSelectedId(record.id)}
                          className={`flex w-full items-center gap-2 rounded-md border p-1.5 text-left transition-colors ${
                            selected?.id === record.id
                              ? 'border-primary/60 bg-primary/10'
                              : 'border-transparent hover:border-border hover:bg-accent/60'
                          }`}
                        >
                          <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded bg-background/70">
                            {record.imagePath ? (
                              <img
                                src={filePathToMediaUrl(record.imagePath)}
                                alt=""
                                className="size-full object-cover"
                                draggable={false}
                              />
                            ) : (
                              <ImageOff className="size-5 text-muted-foreground/60" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[11px] text-foreground">
                              {record.title || t('sleep.history.untitled')}
                            </span>
                            <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                              {formatDreamDate(record.createdAt)}
                            </span>
                          </span>
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="right" align="start">
                        {record.sleepTalk || t('sleep.history.noSleepTalk')}
                      </TooltipContent>
                    </Tooltip>
                  ))}
                </div>
              ))}
              <div ref={sentinelRef} className="h-1" aria-hidden="true" />
              {loadingMore ? (
                <div className="flex items-center justify-center gap-1.5 py-2 text-[10px] text-muted-foreground">
                  <Loader2 className="size-3 animate-spin" />
                  {t('sleep.history.loadingMore')}
                </div>
              ) : null}
              {pageError ? (
                <div className="flex items-center justify-center gap-2 px-1 py-2 text-[10px] text-red-300">
                  <span>{t('sleep.history.loadMoreFailed')}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => void loadNextPage()}
                  >
                    {t('sleep.history.retry')}
                  </Button>
                </div>
              ) : null}
            </div>

            {totalPages > 1 ? (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-t border-border/60 px-1.5 py-1.5">
                <div className="flex min-w-0 items-center gap-0.5">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-6"
                    aria-label={t('sleep.history.previousPage')}
                    title={t('sleep.history.previousPage')}
                    disabled={!loadedPages[activePage - 1] && activePage <= 1}
                    onClick={() => void loadThroughPage(activePage - 1)}
                  >
                    <ChevronLeft className="size-3.5" />
                  </Button>
                  <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto">
                    {pageNumbers.map((page, index) =>
                      page === 'ellipsis' ? (
                        <span
                          key={`ellipsis-${index}`}
                          className="px-1 text-[10px] text-muted-foreground"
                        >
                          …
                        </span>
                      ) : (
                        <Button
                          key={page}
                          type="button"
                          size="icon"
                          variant={activePage === page ? 'default' : 'ghost'}
                          className="size-6 shrink-0 text-[10px]"
                          aria-label={t('sleep.history.jumpToPage', { page })}
                          title={t('sleep.history.jumpToPage', { page })}
                          onClick={() => void loadThroughPage(page)}
                        >
                          {page}
                        </Button>
                      )
                    )}
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-6"
                    aria-label={t('sleep.history.nextPage')}
                    title={t('sleep.history.nextPage')}
                    disabled={activePage >= totalPages}
                    onClick={() => void loadThroughPage(activePage + 1)}
                  >
                    <ChevronRight className="size-3.5" />
                  </Button>
                </div>
                <span className="shrink-0 text-[10px] text-muted-foreground">
                  {t('sleep.history.pageIndicator', { page: activePage, total: totalPages })}
                </span>
              </div>
            ) : null}
          </div>

          {selected ? (
            <div className="flex h-[min(34rem,65vh)] min-h-[18rem] min-w-0 flex-col gap-3 overflow-y-auto overscroll-contain rounded-md border border-border/60 bg-background/40 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-foreground">
                    {selected.title || t('sleep.history.untitled')}
                  </p>
                  {selected.themeLabel ? (
                    <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                      {selected.themeLabel}
                    </p>
                  ) : null}
                  <p className="mt-0.5 text-[10px] text-muted-foreground">
                    {formatDreamDate(selected.createdAt)}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                  {selected.emotion
                    ? t(`sleep.history.emotions.${selected.emotion}`)
                    : t('sleep.history.unknown')}
                </span>
              </div>

              {selected.imagePath ? (
                <button
                  type="button"
                  className="group relative block w-full overflow-hidden rounded-md border border-border/60 bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={openImage}
                  title={t('sleep.history.openImage')}
                >
                  <img
                    src={filePathToMediaUrl(selected.imagePath)}
                    alt={t('sleep.history.imageAlt')}
                    className="max-h-64 w-full object-contain"
                    draggable={false}
                  />
                  <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded bg-background/85 px-1.5 py-1 text-[10px] text-foreground opacity-0 transition-opacity group-hover:opacity-100">
                    <ExternalLink className="size-3" />
                    {t('sleep.history.openImage')}
                  </span>
                </button>
              ) : (
                <div className="flex h-28 items-center justify-center rounded-md border border-dashed border-border/70 bg-muted/20 text-xs text-muted-foreground">
                  <ImageOff className="mr-1.5 size-4" />
                  {t('sleep.history.noImage')}
                </div>
              )}

              <div className="space-y-2 text-xs">
                <div>
                  <p className="mb-1 text-[10px] font-medium text-muted-foreground">
                    {t('sleep.history.creativePrompt')}
                  </p>
                  <p className="whitespace-pre-wrap break-words rounded bg-muted/40 px-2 py-1.5 leading-relaxed">
                    {selected.creativePrompt || t('sleep.history.defaultPrompt')}
                  </p>
                </div>
                <div>
                  <p className="mb-1 text-[10px] font-medium text-muted-foreground">
                    {t('sleep.history.effectivePrompt')}
                  </p>
                  <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded bg-muted/40 px-2 py-1.5 text-[11px] leading-relaxed">
                    {selected.effectivePrompt || t('sleep.history.notAvailable')}
                  </p>
                </div>
                {selected.keywords.length > 0 ? (
                  <div>
                    <p className="mb-1 text-[10px] font-medium text-muted-foreground">
                      {t('sleep.history.keywords')}
                    </p>
                    <p className="break-words text-[11px] text-muted-foreground">
                      {selected.keywords.join(' · ')}
                    </p>
                  </div>
                ) : null}
                <div>
                  <p className="mb-1 text-[10px] font-medium text-muted-foreground">
                    {t('sleep.history.dream')}
                  </p>
                  <p className="whitespace-pre-wrap break-words leading-relaxed">
                    {selected.dream}
                  </p>
                </div>
                <div>
                  <p className="mb-1 text-[10px] font-medium text-muted-foreground">
                    {t('sleep.history.sleepTalk')}
                  </p>
                  <p className="whitespace-pre-wrap break-words rounded bg-indigo-400/10 px-2 py-1.5 leading-relaxed text-indigo-100">
                    {selected.sleepTalk || t('sleep.history.noSleepTalk')}
                  </p>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </section>
  )
}
