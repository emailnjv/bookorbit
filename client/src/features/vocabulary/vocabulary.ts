import { computed } from 'vue'
import { Permission, type VocabularyFilter, type VocabularyWrite } from '@bookorbit/types'
import { api } from '@/lib/api'
import { usePermissions } from '@/features/auth/composables/usePermissions'

export const root = '/api/v1/vocabulary'
export function useVocabularyAccess() {
  const { hasPermission, isDemoRestrictedAccount } = usePermissions()
  return computed(() => hasPermission(Permission.Vocabulary) && !isDemoRestrictedAccount?.value)
}
export function blankWord(term = '', language = ''): VocabularyWrite {
  return {
    term,
    language: /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{1,8})*$/.test(language) ? language.toLowerCase() : '',
    tags: [],
    definition: '',
    provider: '',
    notes: '',
    favorite: false,
    archived: false,
  }
}
export function params(values: object) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== null) query.set(key, String(value))
  return '?' + query.toString()
}
export async function request<T>(path: string, method = 'GET', payload?: unknown): Promise<T> {
  const res = await api(root + path, {
    method,
    body: payload ? JSON.stringify(payload) : undefined,
    headers: payload ? { 'Content-Type': 'application/json' } : undefined,
  })
  if (!res.ok) {
    const msg = (await res.json().catch(() => null))?.message
    throw new Error(Array.isArray(msg) ? msg.join(', ') : msg || 'Vocabulary unavailable. Please retry.')
  }
  return res.json()
}
export function day(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}
export function range(start: string, grain: string) {
  const end = new Date(start + 'T00:00:00')
  if (grain === 'month') end.setMonth(end.getMonth() + 1)
  else end.setDate(end.getDate() + (grain === 'week' ? 7 : 1))
  end.setDate(end.getDate() - 1)
  return { from: start, until: day(end) }
}
export function toFilter(data: Record<string, string>): VocabularyFilter {
  const out: Record<string, unknown> = {}
  for (const key of ['q', 'tag', 'language', 'issue', 'deviceId']) if (data[key]?.trim()) out[key] = data[key].trim()
  if (data.also) out.also = data.also.split(',')
  if (data.bookId) out.bookId = Number(data.bookId)
  for (const key of ['favorite', 'archived']) if (data[key] === 'true') out[key] = true
  for (const key of ['from', 'until']) {
    if (!data[key]) continue
    const d = new Date(data[key] + 'T00:00:00')
    if (!Number.isFinite(d.getTime())) continue
    if (key === 'until') d.setDate(d.getDate() + 1)
    out[key] = d.toISOString()
  }
  return out as VocabularyFilter
}
export const dateLabel = (value: string | null | undefined) => (value ? new Date(value).toLocaleString() : 'Never')
export const issues = {
  review: 'Suggestions to review',
  undefined: 'Missing definition',
  defined: 'Has definition',
  unmatched: 'Unmatched',
  matched: 'Confirmed book',
  context: 'With context',
  unknown: 'Unknown language',
  duplicates: 'Possible duplicate',
  missing: 'Missing on device',
  ambiguous: 'Ambiguous title',
}
