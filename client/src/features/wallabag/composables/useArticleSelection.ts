import { computed, ref, shallowRef, onUnmounted, type Ref } from 'vue'
import type { ArticleFilters, ArticleSelection, ArticleBulkChange, ArticleBulkProgress, ArticleExportPreview, LibraryArticle } from '@bookorbit/types'
import { downloadFromUrl } from '@/lib/download'
import { request, SelectionExpired } from './useArticles'
export function useArticleSelection(filters: Ref<ArticleFilters>, reload: () => Promise<void>) {
  const enabled = ref(false)
  const ids = ref<number[]>([])
  const selectionId = ref<string>()
  const frozen = ref(0)
  const count = computed(() => (selectionId.value ? frozen.value : ids.value.length))
  const message = ref(''),
    running = ref(false)
  let stopped = false
  let generation = 0
  const pending = shallowRef<{ id: string; change: ArticleBulkChange }>()
  function clear() {
    generation++
    enabled.value = false
    ids.value = []
    selectionId.value = undefined
    frozen.value = 0
    pending.value = undefined
    message.value = ''
  }
  function toggle() {
    if (running.value) return
    if (enabled.value) clear()
    else {
      enabled.value = true
      message.value = ''
    }
  }
  function selected(item: LibraryArticle) {
    return selectionId.value ? item.selected : ids.value.includes(item.bookId)
  }
  function choose(item: LibraryArticle) {
    if (selectionId.value || running.value || pending.value) return
    if (selected(item)) ids.value = ids.value.filter((id) => id !== item.bookId)
    else if (ids.value.length < 500) ids.value.push(item.bookId)
    else message.value = 'Select all matching or apply the current selection first.'
  }
  function loaded(items: LibraryArticle[]) {
    const all = items.every(selected)
    if (all) ids.value = ids.value.filter((id) => !items.some((item) => item.bookId === id))
    else {
      const combined = [...new Set([...ids.value, ...items.map((item) => item.bookId)])]
      if (combined.length > 500) {
        message.value = 'Apply this selection or choose all matching articles.'
        return
      }
      ids.value = combined
    }
  }
  async function freeze(all: boolean) {
    if (selectionId.value) return { id: selectionId.value, total: frozen.value }
    return (await (await request('selections', 'POST', { filters: filters.value, ids: all ? undefined : ids.value })).json()) as ArticleSelection
  }
  async function run(task: (token: number) => Promise<void>) {
    if (running.value) return
    running.value = true
    message.value = ''
    const token = generation
    try {
      await task(token)
    } catch (err) {
      if (token !== generation || stopped) return
      if (err instanceof SelectionExpired) {
        clear()
        await reload()
      }
      message.value = err instanceof Error ? err.message : 'Could not update articles'
    } finally {
      running.value = false
    }
  }
  function matching() {
    return run(async (token) => {
      const result = await freeze(true)
      if (generation !== token) return
      selectionId.value = result.id
      frozen.value = result.total
      await reload()
    })
  }
  function retry() {
    if (pending.value) return apply(pending.value.change)
  }
  function apply(change: ArticleBulkChange) {
    if (pending.value && pending.value.change !== change) return
    return run(async (token) => {
      const job = pending.value ?? { id: (await freeze(false)).id, change }
      if (token !== generation || stopped) return
      pending.value = job
      let result: ArticleBulkProgress
      do {
        result = (await (await request('selections/' + job.id + '/apply', 'POST', job.change)).json()) as ArticleBulkProgress
        if (token !== generation || stopped) return
        message.value = `${result.processed} of ${count.value} processed`
      } while (!result.done)
      clear()
      message.value = `${result.succeeded} updated · ${result.skipped} skipped · ${result.failed} failed`
      await reload()
    })
  }
  function download() {
    return run(async (token) => {
      const { id } = await freeze(false)
      const path = 'selections/' + id
      const preview = (await (await request(path + '/preview')).json()) as ArticleExportPreview
      if (token !== generation) return
      message.value = `${preview.eligible} ready · ${preview.skipped} skipped`
      if (preview.eligible && window.confirm(`Download ${preview.eligible} EPUBs as a ZIP? ${preview.skipped} skipped.`)) {
        await downloadFromUrl('/api/v1/wallabag/' + path + '/zip', 'articles.zip')
      }
    })
  }
  onUnmounted(() => {
    stopped = true
  })
  return { enabled, selectionId, count, message, running, selected, choose, toggle, loaded, matching, apply, download, clear, pending, retry }
}
