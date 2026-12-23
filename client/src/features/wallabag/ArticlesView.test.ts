import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { api } from '@/lib/api'
import { triggerBlobDownload } from '@/lib/download'
import { Permission } from '@bookorbit/types'
import ArticleReview from './ArticleReview.vue'
import ArticleDetails from './ArticleDetails.vue'
import ArticlesView from './ArticlesView.vue'
const permitted = vi.hoisted(() => vi.fn<(permission: Permission) => boolean>())
vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ hasPermission: permitted }) }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn<typeof triggerBlobDownload>() }))
vi.mock('@/lib/api', () => ({ api: vi.fn<typeof api>() }))
const page = {
  articles: [{ bookId: 6, fileId: 9, title: 'Reading list', tags: ['books'], favorite: false, archived: false }],
  status: { url: 'https://example.org', running: false },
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
  it('opens the existing reader and patches only the selected field', async () => {
    vi.mocked(api)
      .mockResolvedValueOnce(Response.json(page))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ ...page, articles: [] }))
    const wrapper = view()
    await flushPromises()
    expect(wrapper.findAllComponents(RouterLinkStub).at(-1)?.props('to')).toEqual({ name: 'reader', params: { bookId: 6, fileId: 9 } })
    await wrapper.get('li button').trigger('click')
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
    vi.mocked(api).mockResolvedValueOnce(Response.json({ ...page, articles }))
    const wrapper = view()
    await flushPromises()
    expect(wrapper.findAll('li').map((row) => row.text().includes('Detect author'))).toEqual([false, false, false, true])
    expect(wrapper.text()).toContain('Byline · Alex Reader')
  })
  it('shows pending articles with no reader and hides downloads without the grant', async () => {
    permitted.mockImplementation((p) => p !== Permission.LibraryDownload)
    vi.mocked(api).mockResolvedValueOnce(Response.json({ ...page, articles: [{ ...item, fileId: null, epubReady: false, job: 'failed' }] }))
    const wrapper = view()
    await flushPromises()
    expect(wrapper.find('li a').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Download EPUB')
    expect(wrapper.text()).toContain('Retry')
    expect(api).toHaveBeenCalledWith(expect.stringContaining('includePending=true'), expect.anything())
  })
  it('exports authorized active files individually and skips pending or denied files', async () => {
    const articles = [
      { ...item, epubReady: true },
      { ...item, bookId: 7, fileId: 10, epubReady: false },
      { ...item, bookId: 8, fileId: 11, epubReady: true },
    ]
    vi.mocked(api)
      .mockResolvedValueOnce(Response.json({ ...page, articles }))
      .mockResolvedValueOnce(new Response('file'))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
    const wrapper = view()
    await flushPromises()
    for (const checkbox of wrapper.findAll('li input[type=checkbox]')) await checkbox.setValue(true)
    await wrapper
      .findAll('button')
      .find((b) => b.text().startsWith('Export 2'))!
      .trigger('click')
    await flushPromises()
    expect(
      vi
        .mocked(api)
        .mock.calls.slice(1)
        .map((call) => call[0]),
    ).toEqual(['/api/v1/books/files/9/download', '/api/v1/books/files/11/download'])
    expect(triggerBlobDownload).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('1 failed')
  })
  it('controls the queue and filters review jobs', async () => {
    const response = { ...page, status: { ...page.status, jobs: { review: 1 } } }
    vi.mocked(api)
      .mockResolvedValueOnce(Response.json(response))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json(response))
      .mockResolvedValueOnce(Response.json(response))
    const wrapper = view()
    await flushPromises()
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Pause queue')!
      .trigger('click')
    await flushPromises()
    expect(api).toHaveBeenCalledWith('/api/v1/wallabag/jobs', expect.objectContaining({ method: 'POST', body: '{"action":"pause"}' }))
    await wrapper.get('select[aria-label="Preparation status"]').setValue('review')
    await flushPromises()
    expect(api).toHaveBeenLastCalledWith(expect.stringContaining('job=review'), expect.anything())
  })
})
