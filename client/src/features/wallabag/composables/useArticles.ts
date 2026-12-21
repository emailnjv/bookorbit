import { computed, onMounted, onUnmounted, ref, reactive } from 'vue'
import { Permission, type Article, type ArticlePage, type ArticleState, type WallabagLogin } from '@bookorbit/types'
import { api } from '@/lib/api'
import { usePermissions } from '@/features/auth/composables/usePermissions'

async function request(path: string, method = 'GET', payload?: unknown) {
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
  const lastSync = computed(() => (status.value?.lastSync ? new Date(status.value.lastSync).toLocaleString() : 'Never'))
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  async function refresh(action?: () => Promise<unknown>) {
    if (!allowed.value || busy.value) return
    clearTimeout(timer)
    busy.value = true
    error.value = ''
    try {
      await action?.()
      const params = new URLSearchParams({ q: search.value.trim(), filter: filter.value, tag: tag.value.trim() })
      const before = cursors.value.at(-1)
      if (before) params.set('before', String(before))
      data.value = (await (await request('articles?' + params)).json()) as ArticlePage
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'Unable to load articles.'
    } finally {
      busy.value = false
      if (!disposed && status.value?.running) timer = setTimeout(() => refresh(), 3000)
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
    cursors.value = []
    return refresh()
  }
  function next() {
    const item = articles.value.at(-1)
    if (item) cursors.value.push(item.bookId)
    return refresh()
  }
  function back() {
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
  return {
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
