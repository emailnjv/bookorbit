import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type {
  VocabularyPage,
  VocabularyInfo,
  VocabularyOverview,
  VocabularyQuery,
  VocabularyGroup,
  VocabularyEntry,
  VocabularyFilter,
} from '@bookorbit/types'
import { useBrowseCounts } from '@/composables/useBrowseCounts'
import { params, range, request, toFilter, useVocabularyAccess } from '../vocabulary'

const keys = ['q', 'language', 'deviceId', 'tag', 'bookId', 'from', 'until', 'issue', 'also', 'favorite', 'archived']
export function useVocabulary() {
  const { refreshCounts } = useBrowseCounts()
  const router = useRouter(),
    route = useRoute()
  const allowed = useVocabularyAccess()
  const fields = reactive<Record<string, string>>({})
  const filterKey = computed(() => JSON.stringify(Object.fromEntries(keys.map((k) => [k, String(route.query[k] ?? '')]))))
  const filter = computed(() => toFilter(JSON.parse(filterKey.value)))
  const entryId = computed(() => String(route.query.entry || ''))
  const info = ref<VocabularyInfo>()
  const overview = computed(() => route.query.tab === 'overview' && !entryId.value && info.value?.toolsEnabled !== false)
  const grain = ref<NonNullable<VocabularyQuery['grain']>>('day')
  const groupPage = ref(0)
  const stats = ref<VocabularyOverview>()
  const page = ref<VocabularyPage>(),
    back = ref<string[]>([]),
    selected = ref<string[]>([])
  const error = ref(''),
    loading = ref(false)
  const scope = computed<VocabularyFilter>(() => (selected.value.length ? { ...filter.value, ids: selected.value } : filter.value))
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  let generation = 0
  async function refresh(listOnly = false) {
    if (!allowed.value) return
    const token = ++generation
    error.value = ''
    loading.value = true
    try {
      const query = filter.value
      const [words, summary] = await Promise.all([
        overview.value ? undefined : request<VocabularyPage>(params({ ...query, cursor: back.value.at(-1) })),
        listOnly ? info.value : request<VocabularyInfo>('/info' + params(query)),
      ])
      if (token !== generation) return
      page.value = words
      info.value = summary
      if (overview.value && summary?.toolsEnabled) {
        const metrics = await request<VocabularyOverview>('/stats' + params({ ...query, timezone, groupPage: groupPage.value, grain: grain.value }))
        if (token === generation) stats.value = metrics
      }
    } catch (e) {
      if (token === generation) error.value = String(e)
    } finally {
      if (token === generation) loading.value = false
    }
  }
  function reload() {
    if (allowed.value) void refreshCounts()
    selected.value = []
    back.value = []
    groupPage.value = 0
    return refresh()
  }
  watch(
    [filter, overview, allowed],
    () => {
      for (const k of keys) fields[k] = String(route.query[k] || '')
      stats.value = undefined
      page.value = undefined
      void reload()
    },
    { immediate: true },
  )
  watch(grain, () => {
    groupPage.value = 0
    void refresh()
  })
  function update(query: Record<string, string | undefined>) {
    const next = Object.fromEntries(Object.entries(query).filter(([, v]) => v))
    return router.push({ name: 'vocabulary', query: next })
  }
  function current() {
    return Object.fromEntries(keys.map((k) => [k, route.query[k]?.toString()]))
  }
  function apply() {
    return update({ ...fields, also: '', tab: overview.value ? 'overview' : '' })
  }
  function reset() {
    return update({ tab: overview.value ? 'overview' : '' })
  }
  function collection() {
    return update(current())
  }
  function summary() {
    return update({ ...current(), tab: 'overview' })
  }
  function add() {
    return update({ ...current(), entry: 'new' })
  }
  function open(entry: VocabularyEntry) {
    return update({ ...current(), entry: entry.id })
  }
  function saved(entry: VocabularyEntry) {
    void refreshCounts()
    if (entryId.value !== entry.id) void open(entry)
    void refresh()
  }
  function next() {
    if (page.value?.nextCursor) {
      back.value.push(page.value.nextCursor)
      void refresh(true)
    }
  }
  function previous() {
    back.value.pop()
    void refresh(true)
  }
  function moreGroups() {
    groupPage.value++
    void refresh()
  }
  function fewerGroups() {
    groupPage.value--
    void refresh()
  }
  function drill(values: Record<string, string>) {
    const base = current()
    if (values.issue && base.issue && values.issue !== base.issue) {
      const previous = new Set((base.also || '').split(',').filter(Boolean))
      previous.add(base.issue)
      previous.delete(values.issue)
      base.also = [...previous].join(',')
    }
    return update({ ...base, ...values })
  }
  function group(key: string, item: VocabularyGroup) {
    if (key === 'days') {
      const r = range(item.value, grain.value)
      if (fields.from && fields.from > r.from) r.from = fields.from
      if (fields.until && fields.until < r.until) r.until = fields.until
      return drill(r)
    }
    if (key === 'languages' && !item.value) return drill({ language: '', issue: 'unknown' })
    const map: Record<string, string> = { devices: 'deviceId', books: 'bookId', tags: 'tag', languages: 'language' }
    return drill({ [map[key]!]: item.value })
  }
  async function purge(device: VocabularyOverview['devices'][number], contextOnly: boolean) {
    const what = contextOnly ? 'Erase saved passages' : 'Remove device sources and unedited words'
    if (
      !window.confirm(
        what +
          ' for ' +
          device.deviceId +
          '? This device has ' +
          device.words +
          ' sources across ' +
          device.entries +
          ' entries, including ' +
          device.context +
          ' passages. Sync will require fresh consent.',
      )
    )
      return
    try {
      await request('/imports/' + device.deviceId + (contextOnly ? '/context' : ''), 'DELETE')
      await reload()
    } catch (e) {
      error.value = String(e)
    }
  }
  return {
    allowed,
    info,
    fields,
    scope,
    entryId,
    overview,
    stats,
    page,
    back,
    selected,
    error,
    loading,
    grain,
    groupPage,
    timezone,
    apply,
    reset,
    collection,
    summary,
    open,
    add,
    saved,
    next,
    previous,
    drill,
    group,
    purge,
    moreGroups,
    fewerGroups,
    reload,
  }
}
