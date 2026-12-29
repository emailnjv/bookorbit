import { onMounted, reactive, ref, watch } from 'vue'
import type { DictionaryResult, VocabularyEntry, VocabularySource, VocabularyBook, VocabularyEdit, VocabularyPage } from '@bookorbit/types'
import { useDictionary } from '@/features/reader/epub/composables/useDictionary'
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
  const senses = ref<DictionaryResult | null>()
  const results = ref<VocabularyBook[]>([]),
    duplicates = ref<VocabularyEntry[]>([])
  const dictionary = useDictionary()
  const key = (word: string) => word.trim().normalize('NFC').toLowerCase()
  function fill(value: VocabularyEntry) {
    entry.value = value
    const { term, language, definition, provider, notes, favorite, archived } = value
    Object.assign(draft, { term, language, definition, provider, notes, favorite, archived })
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
      senses.value = undefined
    },
  )
  async function save(extra?: Partial<VocabularyEdit>) {
    if (saving.value) return
    saving.value = true
    error.value = ''
    try {
      const data = {
        ...draft,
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
      const page = await request<VocabularyPage>(params({ q: draft.term.slice(0, 180), issue: 'duplicates', limit: 100 }))
      duplicates.value = page.items.filter((item) => item.id !== id && key(item.term) === key(draft.term))
      if (!duplicates.value.length) error.value = 'No matching active words found.'
    } catch (e) {
      error.value = String(e)
    }
  }
  function link(target: VocabularyEntry) {
    if (window.confirm('Move this source to the selected entry? This keeps both definitions and archives the original if no sources remain.'))
      return save({ sourceId: choosing.value, targetId: target.id })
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
    error.value = ''
    try {
      const result = await dictionary.lookup(term, language, true)
      if (term === draft.term && language === draft.language) senses.value = result
    } catch {
      error.value = 'Lookup failed. You can still write your own definition.'
    } finally {
      looking.value = false
    }
  }
  function pick(definition: string, word: string) {
    if (draft.definition && draft.definition !== definition && !window.confirm('Replace the definition in this draft?')) return
    const free = senses.value?.provider === 'free-dictionary'
    const license = free ? '3.0' : '4.0'
    draft.definition = definition
    draft.provider =
      (free ? 'Free Dictionary API via ' : '') +
      'Wiktionary contributors, https://en.wiktionary.org/wiki/' +
      encodeURIComponent(word) +
      ' · CC BY-SA ' +
      license +
      ' https://creativecommons.org/licenses/by-sa/' +
      license +
      '/'
    senses.value = undefined
  }
  function edited() {
    if (draft.provider && !draft.provider.endsWith(' (edited)')) draft.provider += ' (edited)'
    if (!draft.definition) draft.provider = ''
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
  }
}
