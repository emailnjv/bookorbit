import { computed, ref, reactive, watch, onMounted, onUnmounted, nextTick, type Ref } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import {
  articleSorts,
  articleStates,
  type ArticleBrowsePage,
  type ArticleBrowseRequest,
  type ArticleFilters,
  type ArticlePage,
  type LibraryArticle,
} from '@bookorbit/types'
import { useAuth } from '@/features/auth/composables/useAuth'
import { storage } from '@/services/storage'
import { request, SelectionExpired } from './useArticles'
import { useArticleSelection } from './useArticleSelection'
export const stateLabels = { all: 'All', unread: 'Unread', inProgress: 'In Progress', archived: 'Archived' }
export const sortLabels = {
  title: 'Title',
  author: 'Author',
  publisher: 'Publisher',
  added: 'Date added',
  published: 'Published',
  lastRead: 'Last read',
  progress: 'Progress',
  minutes: 'Reading time',
}
export interface ArticleDisplay {
  view: 'grid' | 'list' | 'table'
  size: number
  gap: number
  badges: boolean
  title: 'overlay' | 'below' | 'cover'
}
interface Preferences extends ArticleDisplay {
  filters: ArticleFilters
  sort: (typeof articleSorts)[number]
  direction: 'asc' | 'desc'
}
function defaults(): Preferences {
  return { view: 'grid', size: 145, gap: 24, badges: true, title: 'overlay', filters: { state: 'unread' }, sort: 'added', direction: 'desc' }
}
function initial(key: string) {
  const saved = storage.get<Preferences | null>(key, null)
  if (
    !saved ||
    !['grid', 'list', 'table'].includes(saved.view) ||
    !articleSorts.includes(saved.sort) ||
    !articleStates.includes(saved.filters?.state ?? 'all')
  )
    return defaults()
  return { ...defaults(), ...saved }
}
type Position = { q: string; offset: number; top: number }
let lastVisit: (Position & { user: number | undefined; beforeReview?: Position }) | undefined
export function useArticleBrowser(status: Ref<NonNullable<ArticlePage['status']>>) {
  const id = useAuth().user.value?.id
  const key = 'bookorbit:articles:' + id
  const saved = lastVisit?.user === id ? lastVisit : undefined
  lastVisit = undefined
  const prefs = reactive(initial(key))
  const beforeReview = ref(saved?.beforeReview)
  const reviewing = computed(() => !!beforeReview.value)
  let restore: Position | undefined
  const q = ref(saved?.q ?? '')
  const offset = ref(saved?.offset ?? 0)
  const viewport = ref<HTMLElement>()
  const page = ref<ArticleBrowsePage>()
  const error = ref(''),
    loading = ref(false)
  const filtersOpen = ref(false)
  const advanced = computed(() =>
    Object.fromEntries(Object.entries(prefs.filters).filter(([k, v]) => !['state', 'favoritesOnly'].includes(k) && v != null && v !== '')),
  )
  const filters = computed<ArticleFilters>(() => ({
    ...(reviewing.value ? { state: 'all' as const, job: 'review' as const } : prefs.filters),
    q: q.value.trim() || undefined,
  }))
  const state = computed(() => filters.value.state ?? 'all')
  const selection = useArticleSelection(filters, () => load())
  const { selectionId, clear } = selection
  const total = computed(() => page.value?.total ?? 0)
  const size = computed(() => page.value?.pageSize ?? 30)
  const letters = computed(() => {
    let start = 0
    const buckets = page.value?.letters ?? {}
    const keys = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
    if (prefs.direction === 'desc') keys.reverse()
    return keys.map((label) => {
      const count = buckets[label] ?? 0
      const entry = { label, start, count }
      start += count
      return entry
    })
  })
  const sortLabel = computed(() => (prefs.sort === 'added' ? (prefs.direction === 'desc' ? 'Newest' : 'Oldest') : sortLabels[prefs.sort]))
  let seq = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  async function load(top?: number): Promise<void> {
    const token = ++seq
    const body: ArticleBrowseRequest = {
      ...filters.value,
      offset: offset.value,
      sort: prefs.sort,
      direction: prefs.direction,
      selectionId: selectionId.value,
    }
    error.value = ''
    loading.value = true
    try {
      const result = (await (await request('browse', 'POST', body)).json()) as ArticleBrowsePage
      if (disposed || token !== seq) return
      if (offset.value && offset.value >= result.total) {
        offset.value = Math.max(0, Math.floor((result.total - 1) / result.pageSize) * result.pageSize)
        return load(0)
      }
      page.value = result
      await nextTick()
      if (viewport.value && top != null) viewport.value.scrollTop = top
    } catch (err) {
      if (token === seq && err instanceof SelectionExpired && selectionId.value) {
        clear()
        selection.message.value = err.message
        return load()
      }
      if (token === seq) error.value = err instanceof Error ? err.message : 'Could not browse articles'
    } finally {
      if (token === seq) loading.value = false
    }
  }
  function reload() {
    return load()
  }
  function go(n: number) {
    offset.value = Math.max(0, n)
    return load(0)
  }
  function previous() {
    return go(offset.value - size.value)
  }
  function next() {
    return go(offset.value + size.value)
  }
  function setState(value: typeof state.value) {
    prefs.filters.state = value
  }
  function toggleFavorites() {
    prefs.filters.favoritesOnly = !prefs.filters.favoritesOnly
  }
  function toggleFilters() {
    filtersOpen.value = !filtersOpen.value
  }
  function apply(value: ArticleFilters) {
    prefs.filters = { ...value, state: state.value, favoritesOnly: filters.value.favoritesOnly }
    filtersOpen.value = false
  }
  function reset() {
    q.value = ''
    beforeReview.value = undefined
    prefs.filters = { state: 'all' }
    filtersOpen.value = false
  }
  function clearSearch() {
    q.value = ''
  }
  function direction() {
    prefs.direction = prefs.direction === 'asc' ? 'desc' : 'asc'
  }
  function position(): Position {
    return { q: q.value, offset: offset.value, top: viewport.value?.scrollTop ?? 0 }
  }
  function reviews() {
    if (beforeReview.value) {
      restore = beforeReview.value
      beforeReview.value = undefined
      q.value = restore.q
    } else {
      beforeReview.value = position()
      q.value = ''
    }
    filtersOpen.value = false
  }
  async function change(item: LibraryArticle, action: 'favorite' | 'archive' | 'retry') {
    try {
      if (action === 'retry') await request('articles/' + item.bookId + '/retry', 'POST')
      else await request('articles/' + item.bookId, 'PATCH', action === 'archive' ? { archived: !item.archived } : { favorite: !item.favorite })
      await load()
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Could not update article'
    }
  }
  watch(prefs, () => storage.set(key, prefs), { deep: true })
  watch([filters, () => prefs.sort, () => prefs.direction], ([now], [before]) => {
    if (now !== before) clear()
    ++seq
    clearTimeout(timer)
    if (restore) {
      offset.value = restore.offset
      void load(restore.top)
      restore = undefined
    } else if (now.q !== before.q) timer = setTimeout(() => go(0), 250)
    else void go(0)
  })
  watch(status, (current, previous) => {
    if (selection.running.value || loading.value) return
    const refreshed =
      current.lastSync !== previous.lastSync || current.running !== previous.running || JSON.stringify(current.jobs) !== JSON.stringify(previous.jobs)
    if (refreshed || (!current.paused && page.value?.articles.some((item) => item.previewPending))) void load()
  })
  onMounted(() => load(saved?.top))
  onBeforeRouteLeave((to) => {
    if (selection.running.value && selection.pending.value) return false
    if (to.name === 'article-details' || to.name === 'reader')
      lastVisit = {
        user: id,
        ...position(),
        beforeReview: beforeReview.value,
      }
  })
  onUnmounted(() => {
    disposed = true
    clearTimeout(timer)
  })
  return {
    prefs,
    q,
    page,
    loading,
    error,
    sortLabel,
    offset,
    total,
    size,
    viewport,
    letters,
    advanced,
    state,
    selection,
    filtersOpen,
    reviewing,
    go,
    previous,
    next,
    setState,
    toggleFavorites,
    toggleFilters,
    apply,
    reset,
    clearSearch,
    direction,
    reviews,
    reload,
    change,
  }
}
