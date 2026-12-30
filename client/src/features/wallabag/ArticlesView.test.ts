import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { api } from '@/lib/api'
import { triggerBlobDownload } from '@/lib/download'
import { computed } from 'vue'
import ArticlePage from './ArticlePage.vue'
import { useArticleDownloads } from './composables/useArticleDownloads'
import { Permission } from '@bookorbit/types'
import ArticleReview from './ArticleReview.vue'
import ArticleDetails from './ArticleDetails.vue'
import ArticlesView from './ArticlesView.vue'
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: { value: { id: 17 } } }) }))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => ({ query: { view: 'wallabag' }, params: { bookId: '6' } }),
  onBeforeRouteLeave: vi.fn<typeof import('vue-router').onBeforeRouteLeave>(),
}))
const permitted = vi.hoisted(() => vi.fn<(permission: Permission) => boolean>())
vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ hasPermission: permitted }) }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn<typeof triggerBlobDownload>() }))
vi.mock('@/lib/api', () => ({ api: vi.fn<typeof api>() }))
const page = {
  counts: { unread: 1, inProgress: 0, archived: 0, all: 1 },
  letters: {},
  total: 1,
  pageSize: 30,
  articles: [
    {
      bookId: 6,
      fileId: 9,
      title: 'Reading list',
      readingState: 'unread',
      addedAt: '2026-01-01',
      progress: 0,
      epubReady: true,
      job: 'ready',
      tags: ['books'],
      favorite: false,
      archived: false,
    },
  ],
  status: { url: 'https://example.org', running: false },
}
beforeEach(() => {
  localStorage.clear()
  permitted.mockReturnValue(true)
})
function details() {
  return mount(ArticlePage, { global: { stubs: { RouterLink: RouterLinkStub } } })
}
function view() {
  return mount(ArticlesView, { global: { stubs: { RouterLink: RouterLinkStub } } })
}
describe('Articles', () => {
  beforeEach(() => {
    vi.mocked(api).mockReset()
    permitted.mockReturnValue(true)
  })
  it('checks permission before requesting account data', async () => {
    permitted.mockReturnValue(false)
    const wrapper = view()
    await flushPromises()
    expect(api).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('permission')
  })
  it('links to article details and the reader, then patches only the selected field', async () => {
    vi.mocked(api)
      .mockResolvedValueOnce(Response.json(page))
      .mockResolvedValueOnce(Response.json(page))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ ...page, articles: [] }))
    const wrapper = view()
    await flushPromises()
    expect(wrapper.findAllComponents(RouterLinkStub).at(-1)?.props('to')).toEqual({ name: 'reader', params: { bookId: 6, fileId: 9 } })
    expect(wrapper.findAllComponents(RouterLinkStub).map((link) => link.props('to'))).toContainEqual(
      expect.objectContaining({ name: 'article-details' }),
    )
    expect(api).toHaveBeenCalledWith(
      '/api/v1/wallabag/browse',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ state: 'unread', offset: 0, sort: 'added', direction: 'desc' }) }),
    )
    await wrapper.get('li button[aria-label="Archive"]').trigger('click')
    await flushPromises()
    expect(api).toHaveBeenCalledWith(
      '/api/v1/wallabag/articles/6',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ archived: true }) }),
    )
    expect(wrapper.find('li').exists()).toBe(false)
  })
})

const item = { bookId: 6, fileId: 9, title: 'Saved article', tags: [], archived: false, favorite: false }
const replacement = {
  token: 'a'.repeat(64),
  text: '😀 Hello there. Hello again.',
  positions: [{ id: 42, quote: 'Hello', matches: [2, 15] }],
  resume: { percentage: 20, matched: null },
  blocked: false,
}
describe('Article replacement review', () => {
  beforeEach(() => vi.mocked(api).mockReset())
  it('requires explicit choices and sends Unicode code point offsets only on acceptance', async () => {
    vi.mocked(api)
      .mockResolvedValueOnce(Response.json(replacement))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    const wrapper = mount(ArticleReview, { props: { item } })
    await flushPromises()
    expect(api).toHaveBeenCalledWith('/api/v1/wallabag/articles/6/preview', expect.objectContaining({ method: 'GET' }))
    const accept = wrapper.findAll('button').at(-1)!
    expect(accept.attributes('disabled')).toBeDefined()
    await wrapper.findAll('input').at(-1)!.setValue()
    expect(accept.attributes('disabled')).toBeDefined()
    const text = wrapper.get('textarea')
    text.element.setSelectionRange(3, 3)
    await text.trigger('click')
    expect(api).toHaveBeenCalledTimes(1)
    expect(accept.attributes('disabled')).toBeUndefined()
    await accept.trigger('click')
    await flushPromises()
    expect(api).toHaveBeenLastCalledWith(
      '/api/v1/wallabag/articles/6/accept',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ token: replacement.token, choices: [{ id: 42, at: 15 }], resumeAt: 2 }) }),
    )
    expect(wrapper.emitted('changed')).toHaveLength(1)
  })
  it.each([
    { blocked: true, matches: [2] },
    { blocked: false, matches: [] },
  ])('prevents promotion when recovery is unsafe and allows deferral without writes', async ({ blocked, matches }) => {
    vi.mocked(api).mockResolvedValueOnce(Response.json({ ...replacement, blocked, positions: [{ id: 42, quote: 'Hello', matches }], resume: null }))
    const wrapper = mount(ArticleReview, { props: { item } })
    await flushPromises()
    expect(wrapper.findAll('button').at(-1)!.attributes('disabled')).toBeDefined()
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(api).toHaveBeenCalledTimes(1)
  })
  async function submitReview(cancel: boolean) {
    vi.mocked(api)
      .mockResolvedValueOnce(Response.json({ ...replacement, positions: [], resume: null }))
      .mockResolvedValueOnce(new Response(null, { status: cancel ? 204 : 409 }))
    const wrapper = mount(ArticleReview, { props: { item } })
    await flushPromises()
    await wrapper
      .findAll('button')
      .at(cancel ? 1 : 2)!
      .trigger('click')
    await flushPromises()
    return wrapper
  }
  it('cancels via the selected article', async () => {
    await submitReview(true)
    expect(api).toHaveBeenLastCalledWith('/api/v1/wallabag/articles/6/cancel', expect.objectContaining({ method: 'POST' }))
  })
  it('invalidates a stale comparison', async () => {
    const wrapper = await submitReview(false)
    expect(wrapper.text()).toContain('newer reading activity')
    expect(wrapper.findAll('button').at(-1)!.attributes('disabled')).toBeDefined()
  })
})
describe('Article management', () => {
  beforeEach(() => {
    vi.mocked(api).mockReset()
    vi.mocked(triggerBlobDownload).mockReset()
    permitted.mockReturnValue(true)
  })
  it('saves only changed fields, preserves unrelated locks and shows the actual path scope', async () => {
    vi.mocked(api).mockResolvedValueOnce(new Response(null, { status: 204 }))
    const wrapper = mount(ArticleDetails, {
      props: {
        item: {
          ...item,
          lockedFields: ['title', 'genres'],
          suggestedPublisher: 'Paper',
          source: { url: 'https://host.test/press/story', authors: [], site: null, publishedAt: null, language: null },
        },
      },
    })
    expect(wrapper.get('input').attributes('disabled')).toBeDefined()
    await wrapper.get('button').trigger('click')
    expect(wrapper.text()).toContain('host.test/press/')
    await wrapper.get('select').setValue('path')
    await wrapper.get('input[value="authors"]').setValue(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api).toHaveBeenCalledWith('/api/v1/wallabag/articles/6/metadata', expect.objectContaining({ method: 'PATCH' }))
    expect(JSON.parse(String(vi.mocked(api).mock.calls[0]?.[1]?.body))).toEqual({
      publisher: 'Paper',
      rule: 'path',
      lockedFields: ['title', 'genres', 'authors'],
    })
  })
  it('keeps detection off for supplied bylines, approved profiles and author locks', async () => {
    const articles = [
      { ...item, source: { authors: ['Alex Reader'] } },
      { ...item, bookId: 7, authors: [{ id: 1, name: 'Pat Writer' }] },
      { ...item, bookId: 8, lockedFields: ['authors'] },
      { ...item, bookId: 9 },
    ]
    for (const article of articles) {
      vi.mocked(api)
        .mockResolvedValueOnce(Response.json({ ...page.articles[0], ...article }))
        .mockResolvedValueOnce(Response.json({ items: [], total: 0 }))
      const wrapper = details()
      await flushPromises()
      expect(wrapper.text().includes('Detect author')).toBe(article.bookId === 9)
      expect(wrapper.text().includes('Alex Reader')).toBe(article.bookId === 6)
      wrapper.unmount()
    }
  })
  it('shows pending articles with no reader and hides downloads without the grant', async () => {
    permitted.mockImplementation((p) => p !== Permission.LibraryDownload)
    vi.mocked(api)
      .mockResolvedValueOnce(Response.json({ ...page.articles[0], fileId: null, epubReady: false, job: 'failed' }))
      .mockResolvedValueOnce(Response.json({ items: [], total: 0 }))
    const wrapper = details()
    await flushPromises()
    expect(wrapper.findAllComponents(RouterLinkStub).map((link) => link.props('to'))).not.toContainEqual(expect.objectContaining({ name: 'reader' }))
    expect(wrapper.text()).not.toContain('Download EPUB')
    expect(wrapper.text()).toContain('Retry')
    expect(api).toHaveBeenCalledWith('/api/v1/wallabag/articles/6', expect.anything())
  })
  it('exports authorized active files individually and skips pending or denied files', async () => {
    const articles = [
      { ...item, epubReady: true },
      { ...item, bookId: 7, fileId: 10, epubReady: false },
      { ...item, bookId: 8, fileId: 11, epubReady: true },
    ]
    vi.mocked(api)
      .mockResolvedValueOnce(new Response('file'))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
    let downloads!: ReturnType<typeof useArticleDownloads>
    const wrapper = mount({
      setup() {
        downloads = useArticleDownloads(
          computed(() => true),
          computed(() => articles),
        )
      },
      template: '<div />',
    })
    await downloads.exportSelected()
    expect(vi.mocked(api).mock.calls.map((call) => call[0])).toEqual(['/api/v1/books/files/9/download', '/api/v1/books/files/11/download'])
    expect(triggerBlobDownload).toHaveBeenCalledTimes(1)
    expect(downloads.message.value).toContain('1 failed')
    wrapper.unmount()
  })
  it('controls the queue and filters review jobs', async () => {
    const response = { ...page, status: { ...page.status, jobs: { review: 1 } } }
    vi.mocked(api).mockImplementation(async () => Response.json(response))
    const wrapper = view()
    await flushPromises()
    await wrapper.get('button[aria-label="Article preparation and author tools"]').trigger('click')
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Pause queue')!
      .trigger('click')
    await flushPromises()
    expect(api).toHaveBeenCalledWith('/api/v1/wallabag/jobs', expect.objectContaining({ method: 'POST', body: '{"action":"pause"}' }))
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('need review'))!
      .trigger('click')
    await flushPromises()
    expect(JSON.parse(String(vi.mocked(api).mock.calls.at(-1)?.[1]?.body))).toMatchObject({ job: 'review', state: 'all' })
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('Back to results'))!
      .trigger('click')
    await flushPromises()
    expect(JSON.parse(String(vi.mocked(api).mock.calls.at(-1)?.[1]?.body))).toEqual({ state: 'unread', sort: 'added', direction: 'desc', offset: 0 })
    wrapper.unmount()
  })
  it('resumes an interrupted operation only on the original selection and action', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    let attempts = 0
    vi.mocked(api).mockImplementation(async (path) => {
      if (String(path).endsWith('/selections')) return Response.json({ id: 'original', total: 1 })
      if (String(path).endsWith('/apply'))
        return ++attempts === 1
          ? new Response(null, { status: 503 })
          : Response.json({ done: true, processed: 1, succeeded: 1, skipped: 0, failed: 0 })
      return Response.json(page)
    })
    const wrapper = view()
    try {
      await flushPromises()
      await wrapper.get('button[aria-label="Select"]').trigger('click')
      const click = (label: string) =>
        wrapper
          .findAll('button')
          .find((b) => b.text() === label)!
          .trigger('click')
      await click('Select all loaded')
      await click('Apply')
      await flushPromises()
      expect(wrapper.find('[aria-label="Bulk action"]').exists()).toBe(false)
      await click('Retry Archive')
      await flushPromises()
      const attemptsMade = vi.mocked(api).mock.calls.filter(([path]) => String(path).endsWith('/apply'))
      expect(attemptsMade).toHaveLength(2)
      for (const [url, init] of attemptsMade) {
        expect(url).toBe('/api/v1/wallabag/selections/original/apply')
        expect(JSON.parse(String(init?.body))).toEqual({ action: 'archive' })
      }
      expect(wrapper.text()).toContain('1 updated')
    } finally {
      confirm.mockRestore()
      wrapper.unmount()
    }
  })
  it('keeps preferences separate and selects all matches only after a second action', async () => {
    localStorage.setItem('viewMode', 'list')
    vi.mocked(api).mockImplementation(async (path) =>
      Response.json(String(path).endsWith('selections') ? { id: 'frozen', total: 240 } : { ...page, total: 240 }),
    )
    const wrapper = view()
    await flushPromises()
    await wrapper.get('button[aria-label="Favorites"]').trigger('click')
    await flushPromises()
    expect(JSON.parse(String(vi.mocked(api).mock.calls.at(-1)?.[1]?.body))).toMatchObject({ state: 'unread', favoritesOnly: true })
    expect(localStorage.getItem('viewMode')).toBe('list')
    expect(localStorage.getItem('bookorbit:articles:17')).toContain('favoritesOnly')
    await wrapper.get('button[aria-label="Select"]').trigger('click')
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Select all loaded')!
      .trigger('click')
    expect(wrapper.text()).toContain('1 selected')
    expect(wrapper.text()).toContain('Select all 240 matching articles')
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('240 matching'))!
      .trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Selection frozen')
    expect(JSON.parse(String(vi.mocked(api).mock.calls.at(-1)?.[1]?.body))).toMatchObject({ selectionId: 'frozen' })
    await wrapper.get('button[aria-label="Favorites"]').trigger('click')
    expect(wrapper.text()).not.toContain('Selection frozen')
  })
})
