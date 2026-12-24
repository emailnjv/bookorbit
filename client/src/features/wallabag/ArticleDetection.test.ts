import { mount, flushPromises } from '@vue/test-utils'
import { it, expect, vi, beforeEach } from 'vitest'
import { api } from '@/lib/api'
import type { Permission } from '@bookorbit/types'
import ArticleDetection from './ArticleDetection.vue'

const allowed = vi.hoisted(() => vi.fn<(permission: Permission) => boolean>())
vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ hasPermission: allowed }) }))
vi.mock('@/lib/api', () => ({ api: vi.fn<typeof api>() }))
const item = {
  key: 'a'.repeat(64),
  bookId: 3,
  title: 'A saved article',
  state: 'review',
  names: ['M Smith'],
  matches: [],
  credit: 'By M Smith',
  evidence: { excerpts: ['By M Smith'], source: 'saved' },
}
const page = { items: [item], more: false }
beforeEach(() => {
  vi.mocked(api).mockReset()
  allowed.mockReturnValue(true)
})
it('requires explicit approval before persisting an edited suggestion', async () => {
  const view = mount(ArticleDetection, { props: { bookId: 3 } })
  expect(api).not.toHaveBeenCalled()
  vi.mocked(api)
    .mockResolvedValueOnce(new Response(null, { status: 202 }))
    .mockResolvedValueOnce(Response.json(page))
  await view.get('button').trigger('click')
  await flushPromises()
  expect(api).toHaveBeenCalledTimes(2)
  expect(api).toHaveBeenCalledWith('/api/v1/wallabag/detection/3/saved', expect.objectContaining({ method: 'POST' }))
  expect(view.text()).toContain('By M Smith')
  await view.get('textarea').setValue('Mary Smith')
  vi.mocked(api)
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ items: [], more: false }))
  await view.get('article button').trigger('click')
  await flushPromises()
  expect(api).toHaveBeenCalledWith(
    '/api/v1/wallabag/detection/3/review',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ action: 'approve', key: item.key, names: ['Mary Smith'] }) }),
  )
  expect(view.emitted('changed')).toHaveLength(1)
})
it('checks the entire missing list using cursors without requesting any webpage', async () => {
  const view = mount(ArticleDetection)
  vi.mocked(api)
    .mockResolvedValueOnce(Response.json({ count: 8, failed: 0, after: 12 }))
    .mockResolvedValueOnce(Response.json({ count: 1, failed: 0, after: null }))
    .mockResolvedValueOnce(Response.json({ items: [{ ...item, state: 'queued', reason: 'budget' }], more: false }))
  await view.get('button').trigger('click')
  await flushPromises()
  expect(vi.mocked(api).mock.calls.map((c) => c[0])).toEqual([
    '/api/v1/wallabag/detection/missing?after=0',
    '/api/v1/wallabag/detection/missing?after=12',
    '/api/v1/wallabag/detection?after=0',
  ])
  expect(view.text()).toContain('monthly AI budget')
  expect(view.text()).toContain('Server-wide builds')
  expect(view.text()).not.toContain('An administrator can enable')
  expect(view.find('textarea').exists()).toBe(false)
})
it('hides detection controls without permission', () => {
  allowed.mockReturnValue(false)
  expect(mount(ArticleDetection).find('button').exists()).toBe(false)
  expect(api).not.toHaveBeenCalled()
})

it('fills the review form when a queued result arrives', async () => {
  const view = mount(ArticleDetection)
  vi.mocked(api)
    .mockResolvedValueOnce(Response.json({ items: [{ ...item, state: 'queued', names: [] }], more: false }))
    .mockResolvedValueOnce(Response.json(page))
  await view.findAll('button')[1]!.trigger('click')
  await flushPromises()
  await view
    .findAll('button')
    .find((b) => b.text() === 'Refresh suggestions')!
    .trigger('click')
  await flushPromises()
  expect(view.get('textarea').element.value).toBe('M Smith')
})
