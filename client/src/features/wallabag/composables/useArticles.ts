import { computed, onMounted, onUnmounted, ref, reactive } from 'vue'
import { Permission, type ArticleJob, type Article, type ArticlePage, type ArticleState, type WallabagLogin } from '@bookorbit/types'
import { api } from '@/lib/api'
import { usePermissions } from '@/features/auth/composables/usePermissions'

export async function request(path: string, method = 'GET', payload?: unknown) {
  const result = await api('/api/v1/wallabag/' + path, {
    method,
    headers: payload ? { 'Content-Type': 'application/json' } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  })
  if (!result.ok) {
    const message = (await result.json().catch(() => null))?.message
    throw new Error(Array.isArray(message) ? message.join(', ') : message || 'Could not reach Wallabag.')
  }
  return result
}
export function useArticles() {
  const { hasPermission } = usePermissions()
  const allowed = computed(() => hasPermission(Permission.WallabagSync))
  const canDownload = computed(() => hasPermission(Permission.LibraryDownload))
  const job = ref<ArticleJob | ''>('')
  const grid = ref(true)
  const selected = ref<number[]>([])
  const collectionIds = ref<number[]>([])
  const collectionOpen = ref(false)
  const detail = ref<Article>()
  const review = ref<Article>()
  const login = reactive<WallabagLogin>({ url: '', username: '', password: '', clientId: '', clientSecret: '' })
  const data = ref<ArticlePage>(),
    error = ref(''),
    busy = ref(false)
  const search = ref(''),
    tag = ref(''),
    filter = ref('unread'),
    cursors = ref<number[]>([])
  const editing = ref<number>(),
    tags = ref('')
  const status = computed(() => data.value?.status)
  const articles = computed(() => data.value?.articles ?? [])
  const selectedArticles = computed(() => articles.value.filter((item) => selected.value.includes(item.bookId)))
  const processing = computed(
    () =>
      status.value?.running ||
      (!status.value?.paused &&
        (status.value?.jobs?.queued || status.value?.jobs?.running || articles.value.some((a) => a.job === 'queued' || a.job === 'running'))),
  )
  const lastSync = computed(() => (status.value?.lastSync ? new Date(status.value.lastSync).toLocaleString() : 'Never'))
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  let refreshRequested = false
  async function refresh(action?: () => Promise<unknown>) {
    if (!allowed.value) return
    if (busy.value) {
      if (!action) refreshRequested = true
      return
    }
    clearTimeout(timer)
    busy.value = true
    error.value = ''
    try {
      await action?.()
      const params = new URLSearchParams({ includePending: 'true', q: search.value.trim(), filter: filter.value, tag: tag.value.trim() })
      if (job.value) params.set('job', job.value)
      const before = cursors.value.at(-1)
      if (before) params.set('before', String(before))
      data.value = (await (await request('articles?' + params)).json()) as ArticlePage
      selected.value = selectedArticles.value.map((item) => item.bookId)
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'Unable to load articles.'
    } finally {
      busy.value = false
      if (!disposed && refreshRequested) {
        refreshRequested = false
        void refresh()
      } else if (!disposed && processing.value) timer = setTimeout(() => refresh(), 3000)
    }
  }
  onMounted(() => refresh())
  onUnmounted(() => {
    disposed = true
    clearTimeout(timer)
  })
  function connect() {
    return refresh(async () => {
      try {
        await request('connect', 'POST', login)
      } finally {
        login.password = ''
        login.clientSecret = ''
      }
    })
  }
  function sync() {
    return refresh(() => request('sync', 'POST'))
  }
  function find() {
    if (busy.value) return
    selected.value = []
    cursors.value = []
    return refresh()
  }
  function next() {
    if (busy.value) return
    selected.value = []
    const item = articles.value.at(-1)
    if (item) cursors.value.push(item.bookId)
    return refresh()
  }
  function back() {
    if (busy.value) return
    selected.value = []
    cursors.value.pop()
    return refresh()
  }
  function update(item: Article, change: Partial<ArticleState>) {
    return refresh(async () => {
      await request('articles/' + item.bookId, 'PATCH', change)
      editing.value = undefined
    })
  }
  function editTags(item: Article) {
    editing.value = item.bookId
    tags.value = item.tags.join(', ')
  }
  function saveTags(item: Article) {
    return update(item, {
      tags: tags.value
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    })
  }
  function archive(item: Article) {
    return update(item, { archived: !item.archived })
  }
  function favorite(item: Article) {
    return update(item, { favorite: !item.favorite })
  }
  function reload() {
    return refresh()
  }
  function toggleGrid() {
    grid.value = !grid.value
  }
  function showDetails(item: Article) {
    detail.value = item
  }
  function closeDetails() {
    detail.value = undefined
  }
  function showReview(item: Article) {
    review.value = item
  }
  function closeReview() {
    review.value = undefined
  }
  function changed() {
    closeDetails()
    closeReview()
    return refresh()
  }
  function toggleJobs() {
    return refresh(() => request('jobs', 'POST', { action: status.value?.paused ? 'resume' : 'pause' }))
  }
  function retryJobs() {
    return refresh(() => request('jobs', 'POST', { action: 'retry' }))
  }
  function retry(item: Article) {
    return refresh(() => request('articles/' + item.bookId + '/retry', 'POST'))
  }
  function openCollections(ids: number[]) {
    collectionIds.value = [...ids]
    collectionOpen.value = true
  }
  function selectedCollections() {
    openCollections(selected.value)
  }
  function itemCollections(item: Article) {
    openCollections([item.bookId])
  }
  return {
    job,
    grid,
    toggleGrid,
    selected,
    selectedArticles,
    collectionOpen,
    collectionIds,
    itemCollections,
    selectedCollections,
    detail,
    review,
    showDetails,
    closeDetails,
    showReview,
    closeReview,
    reload,
    changed,
    toggleJobs,
    retryJobs,
    retry,
    canDownload,
    allowed,
    login,
    error,
    busy,
    data,
    status,
    articles,
    lastSync,
    editing,
    tags,
    search,
    tag,
    filter,
    cursors,
    connect,
    sync,
    find,
    next,
    back,
    editTags,
    saveTags,
    archive,
    favorite,
  }
}
