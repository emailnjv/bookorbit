import { computed, reactive, ref } from 'vue'
import type { Article } from '@bookorbit/types'
import { request } from './useArticles'

export const lockFields = [
  ['title', 'Title'],
  ['authors', 'Authors'],
  ['publisher', 'Publisher'],
  ['description', 'Description'],
  ['language', 'Language'],
  ['publishedYear', 'Publication date'],
  ['cover', 'Cover'],
] as const
const lines = (value: string) => [
  ...new Set(
    value
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
  ),
]

export function useArticleDetails(item: Article, changed: () => void) {
  const initial = {
    title: item.title,
    authors: item.authors?.map((a) => a.name).join('\n') ?? '',
    publisher: item.publisher ?? '',
    description: item.description ?? '',
    language: item.language ?? '',
    publishedDate: item.publishedDate?.slice(0, 10) ?? '',
  }
  const draft = reactive({ ...initial })
  const locked = ref([...(item.lockedFields ?? [])])
  const rule = ref<'once' | 'site' | 'path'>('once')
  const aliases = ref('')
  const error = ref('')
  const busy = ref(false)
  const sourceUrl = computed(() => {
    try {
      const url = new URL(item.source?.url ?? '')
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : ''
    } catch {
      return ''
    }
  })
  const site = computed(() => (sourceUrl.value ? new URL(sourceUrl.value).hostname.replace(/^www\./, '') : ''))
  const prefix = computed(() => {
    const part = sourceUrl.value ? new URL(sourceUrl.value).pathname.split('/')[1] : ''
    return part && part.length <= 200 ? site.value + '/' + part + '/' : ''
  })
  function isLocked(key: string) {
    return item.lockedFields?.includes(key) && locked.value.includes(key)
  }
  function useByline() {
    draft.authors = item.source?.authors.join('\n') ?? ''
  }
  function approvePublisher() {
    draft.publisher = item.suggestedPublisher ?? ''
  }
  const payload = computed(() => {
    const body: Record<string, unknown> = {}
    for (const key of Object.keys(initial) as (keyof typeof initial)[]) {
      if (draft[key] !== initial[key]) body[key] = key === 'authors' ? lines(draft[key]) : draft[key].trim()
    }
    const before = item.lockedFields ?? []
    if (before.length !== locked.value.length || before.some((k) => !locked.value.includes(k))) body.lockedFields = locked.value
    const names = lines(aliases.value)
    if (names.length && draft.publisher.trim()) body.aliases = names
    if (rule.value !== 'once' || names.length || body.publisher !== undefined) {
      body.publisher = draft.publisher.trim()
      body.rule = draft.publisher.trim() ? rule.value : 'once'
    }
    return body
  })
  const valid = computed(() => !!draft.title.trim() && Object.keys(payload.value).length > 0 && (!initial.publishedDate || !!draft.publishedDate))
  async function save() {
    if (busy.value || !valid.value) return
    for (const names of [payload.value.authors, payload.value.aliases]) {
      if (Array.isArray(names) && (names.length > 30 || names.some((name) => name.length > 500))) {
        error.value = 'Use up to 30 names per field and 500 characters per name.'
        return
      }
    }
    busy.value = true
    try {
      await request('articles/' + item.bookId + '/metadata', 'PATCH', payload.value)
      changed()
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'Unable to save article details.'
    } finally {
      busy.value = false
    }
  }
  return { site, prefix, isLocked, draft, locked, rule, aliases, error, busy, sourceUrl, approvePublisher, useByline, valid, save }
}
