import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { api } from '@/lib/api'
import { VOCABULARY_DEFAULTS } from '@bookorbit/types'
import VocabularySettingsView from './VocabularySettingsView.vue'
import SaveVocabulary from './SaveVocabulary.vue'
import VocabularyView from './VocabularyView.vue'
import VocabularyEntry from './VocabularyEntry.vue'
import { blankWord, toFilter, range, root } from './vocabulary'

const state = vi.hoisted(() => ({ allowed: true }))
vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => state.allowed }) }))
vi.mock('@/lib/api', () => ({ api: vi.fn<typeof api>() }))
enableAutoUnmount(afterEach)
const word = { ...blankWord('running', 'en'), id: 'a', revision: 2, firstSeenAt: new Date().toISOString(), sources: [] }
const stats = {
  total: 1,
  matched: 0,
  context: 0,
  defined: 0,
  unknown: 0,
  missing: 0,
  archived: 0,
  duplicates: 0,
  ambiguous: 0,
  groups: { days: [], languages: [], devices: [], tags: [], books: [] },
  devices: [],
}
beforeEach(() => {
  state.allowed = true
  vi.mocked(api)
    .mockReset()
    .mockImplementation(async (path) => {
      const p = String(path).split('?')[0]
      if (p === root + '/info') return Response.json({ toolsEnabled: true, total: 1, books: [], devices: [] })
      if (p === root + '/stats') return Response.json(stats)
      if (p === root + '/selections') return Response.json({ id: 'selected', total: 1, sample: ['running'], expiresAt: word.firstSeenAt })
      if (p === root + '/exports') return Response.json({ id: 'job', state: 'ready', format: 'json', total: 1, processed: 1, skipped: 0 })
      if (p === root + '/a') return Response.json(word)
      return Response.json({ items: [word], nextCursor: null })
    })
})
async function view(path = '/vocabulary') {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ name: 'vocabulary', path: '/vocabulary', component: VocabularyView }] })
  await router.push(path)
  const wrapper = mount(VocabularyView, { global: { plugins: [router] } })
  await flushPromises()
  const click = async (text: string) => {
    const button = wrapper.findAll('button').find((b) => b.text().includes(text))
    expect(button).toBeDefined()
    await button!.trigger('click')
    await flushPromises()
  }
  return { wrapper, router, click }
}
it('keeps private requests and reader controls behind access checks', async () => {
  state.allowed = false
  const { wrapper } = await view()
  expect(wrapper.text()).toContain('access is required')
  expect(
    mount(SaveVocabulary, { props: { term: 'a', language: 'en' } })
      .find('button')
      .exists(),
  ).toBe(false)
  expect(api).not.toHaveBeenCalled()
})
it('posts only editable fields and accessible book ID from the reader', async () => {
  const w = mount(SaveVocabulary, { props: { term: 'running', language: 'en', bookId: 23 } })
  await w.get('button').trigger('click')
  await flushPromises()
  expect(api).toHaveBeenCalledWith(
    root,
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ ...blankWord('running', 'en'), bookId: 23 }) }),
  )
  expect(w.get('button').attributes('disabled')).toBeDefined()
})
it('keeps route filters in the list, overview, details, and export selection with privacy off by default', async () => {
  const { wrapper, click, router } = await view('/vocabulary?tag=sprint')
  expect(api).toHaveBeenCalledWith(root + '?tag=sprint', expect.anything())
  await click('Overview')
  await click('Missing definition')
  expect(router.currentRoute.value.query).toMatchObject({ tag: 'sprint', issue: 'undefined' })
  await click('running')
  expect(wrapper.text()).toContain('Save word')
  await wrapper.get('textarea').setValue('to move')
  await wrapper.get('article form').trigger('submit')
  await flushPromises()
  const patch = vi.mocked(api).mock.calls.find(([, init]) => init?.method === 'PATCH')
  expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({ revision: 2, definition: 'to move' })
  await click('Back to collection')
  await wrapper.get('li input').setValue(true)
  await click('Organize or export')
  expect(api).toHaveBeenCalledWith(
    root + '/selections',
    expect.objectContaining({ body: JSON.stringify({ filter: { tag: 'sprint', issue: 'undefined', ids: ['a'] } }) }),
  )
  await wrapper.get('section form').trigger('submit')
  await flushPromises()
  expect(api).toHaveBeenCalledWith(
    root + '/exports',
    expect.objectContaining({ body: JSON.stringify({ selectionId: 'selected', format: 'json', notes: false, context: false }) }),
  )
  expect(wrapper.text()).toContain('Download json')
})
it('converts calendar periods to a local start and exclusive end', () => {
  expect(range('2024-02-01', 'month')).toEqual({ from: '2024-02-01', until: '2024-02-29' })
  expect(toFilter(range('2024-02-26', 'week')).until).toEqual(new Date(2024, 2, 4).toISOString())
})

it('saves vocabulary preferences separately from import policy and keeps online sources opt-in', async () => {
  const response = {
    settings: { ...VOCABULARY_DEFAULTS },
    policyVersion: 0,
    dictionaries: [{ id: 'free', name: 'Free Dictionary', scope: 'online', language: 'en', ready: true }],
  }
  vi.mocked(api).mockImplementation((path) =>
    Promise.resolve(
      Response.json(
        String(path).endsWith('progress') ? { olderBlanks: 8, ai: { available: false, priced: false, limit: 300, requests: 0 } } : response,
      ),
    ),
  )
  const wrapper = mount(VocabularySettingsView, { global: { stubs: { RouterLink: true } } })
  await flushPromises()
  expect(wrapper.text()).toContain('8 older entries')
  expect(wrapper.text()).toContain('Enable an online dictionary')
  await wrapper.get('input[placeholder*="en or fr"]').setValue('fr')
  await wrapper.get('li input').setValue(true)
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  const body = JSON.parse(String(vi.mocked(api).mock.calls.find(([, opts]) => opts?.method === 'PUT')?.[1]?.body))
  expect(body).toEqual({ ...VOCABULARY_DEFAULTS, defaultLanguage: 'fr', disabled: ['wiktionary'] })
})
it('saves an ordered primary and secondary meaning with their credits', async () => {
  const { wrapper, click } = await view('/vocabulary?entry=a')
  vi.mocked(api).mockImplementationOnce((path) =>
    Promise.resolve(
      Response.json(
        String(path).endsWith('/lookup')
          ? {
              available: true,
              meanings: [
                { text: 'sprint', provider: 'A', primary: true },
                { text: 'operate', provider: 'B', primary: false },
              ],
            }
          : word,
      ),
    ),
  )
  await click('Look up meanings')
  await click('Add all meanings')
  await wrapper.findAll('input[type=radio]')[1]!.setValue(true)
  await wrapper.get('article form').trigger('submit')
  await flushPromises()
  const patch = vi.mocked(api).mock.calls.find(([, opts]) => opts?.method === 'PATCH')
  expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({
    definition: 'operate',
    provider: 'B',
    meanings: [
      { text: 'sprint', provider: 'A', primary: false },
      { text: 'operate', provider: 'B', primary: true },
    ],
  })
})

it('shows a dictionary notice beside usable results without a failure alert', async () => {
  const { wrapper, click } = await view()
  await click('running')
  vi.mocked(api).mockResolvedValueOnce(
    Response.json({
      available: true,
      failed: false,
      notices: [{ source: 'Free Dictionary API', reason: 'blocked', snapshot: true }],
      meanings: [{ text: 'Moving quickly', provider: 'Wiktionary', primary: true }],
    }),
  )
  await click('Look up meanings')
  const article = wrapper.get('article')
  expect(article.get('[role="status"]').text()).toContain('Free Dictionary API')
  expect(article.text()).toContain('local copy')
  expect(article.text()).toContain('Moving quickly')
  expect(article.find('[role="alert"]').exists()).toBe(false)
  await article.get('input').setValue('jump')
  expect(article.text()).not.toContain('Free Dictionary API')
})

it('queues the full English catalog entry in the shared scope and displays indexing progress', async () => {
  let queued = false
  vi.mocked(api).mockImplementation((_path, init) => {
    if (init?.method === 'POST') {
      queued = true
      return Promise.resolve(Response.json({ id: 'reader' }))
    }
    return Promise.resolve(
      Response.json({
        settings: VOCABULARY_DEFAULTS,
        dictionaries: queued
          ? [
              {
                id: 'reader',
                catalogId: 'en-full',
                name: 'reader.dict EN',
                scope: 'shared',
                language: 'en',
                ready: false,
                progress: { phase: 'Indexing', completed: 50, total: 200 },
              },
            ]
          : [],
      }),
    )
  })
  const wrapper = mount(VocabularySettingsView, { props: { manageShared: true }, global: { stubs: { RouterLink: true } } })
  await flushPromises()
  await wrapper.get('[aria-label="Install English full"]').trigger('click')
  await flushPromises()
  const post = vi.mocked(api).mock.calls.find(([, init]) => init?.method === 'POST')
  expect(post?.[0]).toBe(root + '/settings/shared/remote')
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({ language: 'en', url: 'https://www.reader-dict.com/file/en/dict-en-en.zip' })
  expect(wrapper.get('progress').attributes('value')).toBe('50')
  expect(wrapper.text()).toContain('Indexing · 50 of 200')
  expect(wrapper.find('[aria-label="Install English full"]').exists()).toBe(false)
  expect(wrapper.get('input[type=file]').attributes('accept')).toContain('.zip')
})

it('edits a Networking reflection without changing the Tron meaning or losing video context', async () => {
  const concepts = ['Tron', 'Networking'].map((label) => ({
    ...word,
    id: label.toLowerCase(),
    classification: 'domain',
    label,
    term: 'Bandwidth',
    domains: [label],
    notes: 'Reflection for ' + label,
    definition: 'Definition for ' + label,
    encounters:
      label === 'Networking' ? [{ kind: 'video', date: '2026-04-04', offsetSeconds: 82, encounterId: 'dec9bbf6-f66a-4004-83e0-c36c0ed5a5ab' }] : [],
  }))
  vi.mocked(api).mockImplementation(async (path) => Response.json(concepts.find((e) => String(path) === root + '/' + e.id)))
  const editors = concepts.map((e) => mount(VocabularyEntry, { props: { id: e.id, devices: [] } }))
  await flushPromises()
  const reflection = 'textarea[maxlength="10000"]'
  expect((editors[0]!.get(reflection).element as HTMLTextAreaElement).value).toBe('Reflection for Tron')
  const network = editors[1]!
  await network.get(reflection).setValue('Changed on the web')
  await network.get('form').trigger('submit')
  await flushPromises()
  const updates = vi.mocked(api).mock.calls.filter(([, opts]) => opts?.method === 'PATCH')
  expect(updates).toHaveLength(1)
  expect(updates[0]![0]).toBe(root + '/networking')
  expect(JSON.parse(String(updates[0]![1]?.body))).toMatchObject({
    term: 'Bandwidth',
    revision: 2,
    classification: 'domain',
    label: 'Networking',
    domains: ['Networking'],
    notes: 'Changed on the web',
    definition: 'Definition for Networking',
    encounters: concepts[1]!.encounters,
  })
  expect((editors[0]!.get(reflection).element as HTMLTextAreaElement).value).toBe('Reflection for Tron')
})
