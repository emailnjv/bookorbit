import { computed, ref, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { ReportBrowse, ReportPage, ReportEdition } from '@bookorbit/types'
import { Permission } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { reports, useAction, selectedSeries } from './reports'

export function useReportLibrary() {
  const action = useAction(),
    route = useRoute()
  const panel = computed(() =>
    route.query.import || route.query.correct || route.query.draft ? 'import' : route.query.connectors ? 'connectors' : 'library',
  )
  const seriesKey = selectedSeries(route.query.series)
  const importLink = { name: 'articles', query: { import: '1', series: seriesKey } }
  const page = ref<ReportPage>(),
    query = ref<ReportBrowse>({ origin: seriesKey ? 'native' : 'all', filter: 'all' }),
    before = ref<number[]>([])
  function load() {
    return action.run(async () => {
      page.value = await reports<ReportPage>('browse', 'POST', {
        ...query.value,
        seriesKey,
        before: before.value.at(-1),
      })
    })
  }
  function search() {
    before.value = []
    return load()
  }
  function next() {
    if (page.value?.nextBefore) before.value.push(page.value.nextBefore)
    return load()
  }
  function previous() {
    before.value.pop()
    return load()
  }
  if (panel.value === 'library') void search()
  return { ...action, page, query, panel, search, next, previous, before, seriesKey, importLink }
}
export function useIssue() {
  const { hasPermission, isDemoRestrictedAccount } = usePermissions()
  const allowed = computed(() => hasPermission(Permission.ArticleImport) && !isDemoRestrictedAccount.value)
  const canDelete = computed(() => hasPermission(Permission.LibraryDeleteBooks))
  const route = useRoute(),
    router = useRouter(),
    action = useAction()
  const id = computed(() => Number(route.params.id))
  const current = ref<ReportEdition>(),
    editions = ref<ReportEdition[]>([]),
    cursor = ref<number[]>([])
  const path = computed(() => 'issues/' + id.value)
  let timer: ReturnType<typeof setTimeout> | undefined,
    disposed = false
  async function refresh() {
    if (!allowed.value) return
    clearTimeout(timer)
    const base = path.value
    const [detail, rows] = await Promise.all([
      reports<ReportEdition>(base),
      reports<ReportEdition[]>(base + '/editions' + (cursor.value.length ? '?before=' + cursor.value.at(-1) : '')),
    ])
    if (disposed || base !== path.value) return
    current.value = detail
    editions.value = rows
    if (rows.some((row) => ['processing', 'queued'].includes(row.status))) timer = setTimeout(load, 3000)
  }
  function load() {
    return action.run(refresh)
  }
  function older() {
    if (editions.value.length) cursor.value.push(editions.value.at(-1)!.edition)
    return load()
  }
  function newer() {
    cursor.value.pop()
    return load()
  }
  function restore(row: ReportEdition) {
    return action.run(async () => {
      await reports(path.value + '/restore', 'POST', { edition: row.edition, expectedCurrent: current.value?.edition })
      await refresh()
    })
  }
  function retry(row: ReportEdition) {
    return action.run(async () => {
      await reports('imports/' + row.importId + '/retry', 'POST')
      await refresh()
    })
  }
  function toggle(row: ReportEdition, field: 'archived' | 'favorite') {
    return action.run(async () => {
      await reports('editions/' + row.bookId + '/state', 'POST', { field, value: !row[field] })
      await refresh()
    })
  }
  function remove() {
    if (
      !current.value ||
      !window.confirm('Permanently delete all ' + current.value.editions + ' editions, including their notes, highlights, and progress?')
    )
      return
    return action.run(async () => {
      await reports(path.value, 'DELETE', { editions: current.value!.editions })
      await router.replace('/articles')
    })
  }
  onMounted(load)
  watch(id, () => {
    cursor.value = []
    void load()
  })
  onUnmounted(() => {
    disposed = true
    clearTimeout(timer)
  })
  return { ...action, current, editions, older, newer, cursor, restore, retry, toggle, remove, allowed, canDelete, load, id }
}
