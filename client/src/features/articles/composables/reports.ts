import { ref, computed, nextTick } from 'vue'
import { api } from '@/lib/api'
import { Permission, type ReportSeries } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
export const field = 'min-w-0 rounded-lg border bg-background px-3 py-2 text-sm text-foreground'
export const button =
  'inline-flex items-center justify-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50'
export const primary =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50'
export async function reports<T>(path: string, method = 'GET', payload?: unknown): Promise<T> {
  const res = await api('/api/v1/articles/' + path, {
    method,
    headers: payload ? { 'Content-Type': 'application/json' } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  })
  if (!res.ok) {
    const data = await res.json().catch(() => null)
    throw new Error(Array.isArray(data?.message) ? data.message.join(', ') : data?.message || 'Could not complete this action.')
  }
  return res.status === 204 ? (undefined as T) : await res.json()
}
export function useAction() {
  const busy = ref(false),
    error = ref(''),
    alert = ref<HTMLElement>()
  async function run(action: () => Promise<void>) {
    if (busy.value) return
    busy.value = true
    error.value = ''
    try {
      await action()
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Try again'
      await nextTick()
      alert.value?.focus()
    } finally {
      busy.value = false
    }
  }
  return { busy, error, alert, run }
}
export function selectedSeries(value: unknown) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(value) ? value : undefined
}
export function useSeries(action: ReturnType<typeof useAction>) {
  const { hasPermission } = usePermissions()
  const canCreate = computed(() => hasPermission(Permission.ArticleSeriesCreate))
  const series = ref<ReportSeries[]>([]),
    more = ref(false)
  async function loadSeries(append = false) {
    const cursor = append ? series.value.at(-1)?.key : undefined
    const page = await reports<ReportSeries[]>('series' + (cursor ? '?after=' + encodeURIComponent(cursor) : ''))
    more.value = page.length === 50
    series.value = append ? [...series.value, ...page] : page
  }
  async function nextSeries() {
    await action.run(() => loadSeries(true))
  }
  return { canCreate, series, more, loadSeries, nextSeries }
}
