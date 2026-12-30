import { onMounted, reactive, ref, watch } from 'vue'
import type {
  VocabularyDictionaryNotice,
  VocabularyLookup,
  VocabularyMeaning,
  VocabularyEntry,
  VocabularySource,
  VocabularyBook,
  VocabularyEdit,
} from '@bookorbit/types'
import { request, blankWord, params } from '../vocabulary'
export function useVocabularyEntry(id: string, saved: (entry: VocabularyEntry) => void) {
  const entry = ref<VocabularyEntry>()
  const draft = reactive(blankWord())
  const tags = ref(''),
    error = ref(''),
    search = ref(''),
    choosing = ref('')
  const saving = ref(false),
    loading = ref(id !== 'new'),
    looking = ref(false)
  const senses = ref<VocabularyMeaning[]>()
  const notices = ref<VocabularyDictionaryNotice[]>([])
  const needsSetup = ref(false)
  const meanings = ref<VocabularyMeaning[]>([{ text: '', provider: '', primary: true }])
  const results = ref<VocabularyBook[]>([]),
    duplicates = ref<VocabularyEntry[]>([])
  function fill(value: VocabularyEntry) {
    entry.value = value
    const { term, language, definition, provider, notes, favorite, archived } = value
    Object.assign(draft, {
      term,
      language,
      definition,
      provider,
      notes,
      favorite,
      archived,
      classification: value.classification ?? 'general',
      domains: value.domains ?? [],
      label: value.label ?? '',
      encounters: (value.encounters ?? []).map((x) => ({ ...x })),
    })
    meanings.value = value.meanings?.length ? value.meanings.map((m) => ({ ...m })) : [{ text: definition, provider, primary: true }]
    tags.value = value.tags.join(', ')
  }
  onMounted(async () => {
    if (id === 'new') return
    try {
      fill(await request<VocabularyEntry>('/' + encodeURIComponent(id)))
    } catch (e) {
      error.value = String(e)
    } finally {
      loading.value = false
    }
  })
  watch(
    () => [draft.term, draft.language],
    () => {
      notices.value = []
      needsSetup.value = false
      senses.value = undefined
    },
  )
  async function save(extra?: Partial<VocabularyEdit>) {
    if (saving.value) return
    saving.value = true
    error.value = ''
    try {
      const clean = meanings.value.filter((m) => m.text.trim()).map((m) => ({ ...m }))
      const primary = clean.find((m) => m.primary) ?? clean[0]
      if (primary) primary.primary = true
      const data = {
        ...draft,
        meanings: clean,
        definition: primary?.text ?? '',
        provider: primary?.provider ?? '',
        tags: [
          ...new Set(
            tags.value
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean),
          ),
        ],
      }
      const value = entry.value
        ? await request<VocabularyEntry>('/' + encodeURIComponent(id), 'PATCH', { ...data, revision: entry.value.revision, ...extra })
        : await request<VocabularyEntry>('', 'POST', data)
      if (value.id === id) fill(value)
      choosing.value = ''
      notices.value = []
      needsSetup.value = false
      senses.value = undefined
      saved(value)
    } catch (e) {
      error.value = String(e)
    } finally {
      saving.value = false
    }
  }
  function submit() {
    return save()
  }
  function choose(source: VocabularySource) {
    choosing.value = source.id
    search.value = source.sourceTitle?.slice(0, 180) ?? ''
    results.value = []
    duplicates.value = []
  }
  async function findBooks() {
    if (!search.value.trim()) return
    try {
      results.value = await request('/books' + params({ q: search.value }))
    } catch (e) {
      error.value = String(e)
    }
  }
  function match(source: VocabularySource, book: VocabularyBook) {
    return save({ sourceId: source.id, bookId: book.bookId })
  }
  function reject(source: VocabularySource) {
    return save({ sourceId: source.id, reject: true })
  }
  async function findDuplicates(source: VocabularySource) {
    choose(source)
    try {
      duplicates.value = await request<VocabularyEntry[]>('/' + encodeURIComponent(id) + '/duplicates')
      if (!duplicates.value.length) error.value = 'No matching active words found.'
    } catch (e) {
      error.value = String(e)
    }
  }
  function link(target: VocabularyEntry) {
    if (window.confirm('Move this source to the selected entry? This keeps both definitions and archives the original if no sources remain.'))
      return save({ sourceId: choosing.value, targetId: target.id, targetRevision: target.revision })
  }
  async function lookup() {
    if (!draft.term.trim()) return
    if (!draft.language) {
      const lang = window.prompt('Choose a language code for the dictionary, for example en or fr.')
      if (!lang) return
      draft.language = lang.trim().toLowerCase()
    }
    const { term, language } = draft
    looking.value = true
    senses.value = undefined
    notices.value = []
    needsSetup.value = false
    error.value = ''
    try {
      const result = await request<VocabularyLookup>('/settings/lookup', 'POST', {
        term,
        language,
      })
      if (term === draft.term && language === draft.language) {
        senses.value = result.meanings
        needsSetup.value = !result.available
        notices.value = result.notices ?? []
        if (result.failed && !result.meanings.length) error.value = 'Dictionary lookup could not finish. Try again later.'
      }
    } catch (e) {
      error.value = String(e)
    } finally {
      looking.value = false
    }
  }
  function pick(m: VocabularyMeaning) {
    if (meanings.value.some((r) => r.text === m.text && r.partOfSpeech === m.partOfSpeech)) return
    const empty = meanings.value.find((r) => !r.text.trim())
    if (empty) Object.assign(empty, { text: m.text, provider: m.provider, partOfSpeech: m.partOfSpeech })
    else meanings.value.push({ ...m, primary: !meanings.value.length })
  }
  function pickAll() {
    senses.value?.forEach(pick)
    senses.value = undefined
  }
  function addMeaning() {
    meanings.value.push({ text: '', provider: '', primary: !meanings.value.length })
  }
  function primary(index: number) {
    meanings.value.forEach((m, i) => {
      m.primary = i === index
    })
  }
  function remove(index: number) {
    if (meanings.value[index]?.primary && meanings.value.length > 1) {
      error.value = 'Choose a replacement primary meaning before removing this one.'
      return
    }
    error.value = ''
    const [removed] = meanings.value.splice(index, 1)
    if (removed?.primary) primary(0)
    if (!meanings.value.length) addMeaning()
  }
  function move(index: number, delta: number) {
    meanings.value.splice(index + delta, 0, ...meanings.value.splice(index, 1))
  }
  function edited(m: VocabularyMeaning) {
    if (m.provider && !m.provider.endsWith(' (edited)')) m.provider += ' (edited)'
    if (!m.text) m.provider = ''
  }
  function accept() {
    return save({ decision: 'accept' })
  }
  function dismiss() {
    return save({ decision: 'dismiss' })
  }
  function ignore(target: VocabularyEntry) {
    return save({ ignoreDuplicate: target.id })
  }
  return {
    entry,
    draft,
    tags,
    saving,
    loading,
    looking,
    error,
    senses,
    notices,
    results,
    duplicates,
    choosing,
    search,
    submit,
    choose,
    findBooks,
    match,
    reject,
    findDuplicates,
    link,
    lookup,
    pick,
    edited,
    meanings,
    primary,
    remove,
    move,
    addMeaning,
    pickAll,
    needsSetup,
    accept,
    dismiss,
    ignore,
  }
}
