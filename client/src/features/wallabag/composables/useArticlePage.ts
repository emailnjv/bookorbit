import { computed, ref, watch } from 'vue'
import type { LibraryArticle, ArticleState, AnnotationListResponse } from '@bookorbit/types'
import { Permission } from '@bookorbit/types'
import { useRoute } from 'vue-router'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { api } from '@/lib/api'
import { request } from './useArticles'
import { useArticleDownloads } from './useArticleDownloads'
export function useArticlePage() {
  const route = useRoute()
  const id = computed(() => Number(route.params.bookId))
  const { hasPermission } = usePermissions()
  const allowed = computed(() => hasPermission(Permission.WallabagSync))
  const canDownload = computed(() => hasPermission(Permission.LibraryDownload))
  const item = ref<LibraryArticle>()
  const busy = ref(false)
  const error = ref('')
  const annotations = ref<AnnotationListResponse>()
  const notesError = ref('')
  const dialog = ref<'metadata' | 'review' | 'tags' | ''>('')
  const collectionOpen = ref(false)
  const tags = ref('')
  const source = computed(() => {
    const value = item.value?.source?.url
    if (!value || !URL.canParse(value)) return
    const url = new URL(value)
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href
  })
  const authors = computed(() => item.value?.authors?.map((author) => author.name).join(', ') || item.value?.source?.authors?.join(', '))
  const { message, downloading, downloadOne } = useArticleDownloads(
    canDownload,
    computed(() => (item.value ? [item.value] : [])),
  )
  const more = computed(() => annotations.value && annotations.value.page * annotations.value.pageSize < annotations.value.total)
  let serial = 0
  async function notes(page = 1) {
    const current = ++serial
    notesError.value = ''
    try {
      const response = await api('/api/v1/books/' + id.value + '/annotations?page=' + page)
      if (!response.ok) throw new Error('Could not load highlights')
      const data = await response.json()
      if (current === serial) annotations.value = data
    } catch {
      if (current === serial) notesError.value = 'Could not load highlights'
    }
  }
  function next() {
    return notes((annotations.value?.page ?? 0) + 1)
  }
  function previous() {
    return notes(Math.max(1, (annotations.value?.page ?? 1) - 1))
  }
  function close() {
    dialog.value = ''
  }
  function metadata() {
    dialog.value = 'metadata'
  }
  function review() {
    dialog.value = 'review'
  }
  function editTags() {
    tags.value = item.value?.tags.join(', ') ?? ''
    dialog.value = 'tags'
  }
  function collections() {
    collectionOpen.value = true
  }
  function download() {
    if (item.value) return downloadOne(item.value)
  }
  async function refresh(action?: () => Promise<unknown>) {
    if (!allowed.value) return
    const bookId = id.value
    busy.value = true
    error.value = ''
    try {
      await action?.()
      if (id.value !== bookId) return
      close()
      const data: LibraryArticle = await (await request('articles/' + bookId)).json()
      if (id.value !== bookId) return
      item.value = data
      await notes()
    } catch (err) {
      if (id.value === bookId) error.value = err instanceof Error ? err.message : 'Could not load this article'
    } finally {
      if (id.value === bookId) busy.value = false
    }
  }
  function reload() {
    return refresh()
  }
  function patch(change: Partial<ArticleState>) {
    return refresh(() => request('articles/' + id.value, 'PATCH', change))
  }
  function saveTags() {
    return patch({
      tags: tags.value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    })
  }
  function archive() {
    return patch({ archived: !item.value?.archived })
  }
  function favorite() {
    return patch({ favorite: !item.value?.favorite })
  }
  function retry() {
    return refresh(() => request('articles/' + id.value + '/retry', 'POST'))
  }
  watch(
    [id, allowed],
    () => {
      ++serial
      item.value = undefined
      annotations.value = undefined
      collectionOpen.value = false
      close()
      void reload()
    },
    { immediate: true },
  )
  return {
    item,
    allowed,
    busy,
    error,
    canDownload,
    source,
    authors,
    annotations,
    notesError,
    more,
    dialog,
    collectionOpen,
    tags,
    message,
    downloading,
    next,
    previous,
    close,
    metadata,
    review,
    editTags,
    collections,
    download,
    reload,
    saveTags,
    archive,
    favorite,
    retry,
  }
}
