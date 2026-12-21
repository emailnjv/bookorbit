import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { api } from '@/lib/api'
import ArticlesView from './ArticlesView.vue'
const permitted = vi.hoisted(() => vi.fn())
vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ hasPermission: permitted }) }))
vi.mock('@/lib/api', () => ({ api: vi.fn() }))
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
