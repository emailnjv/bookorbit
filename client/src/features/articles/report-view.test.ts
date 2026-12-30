import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils'
import { Permission } from '@bookorbit/types'
import { api } from '@/lib/api'
import ReportImport from './ReportImport.vue'
import ArticlesView from '../wallabag/ArticlesView.vue'
vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => p === Permission.ArticleImport, isDemoRestrictedAccount: false }),
}))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: { value: { id: 7 } } }) }))
const routeQuery = vi.hoisted(() => ({ value: {} as Record<string, string> }))
vi.mock('vue-router', async (orig) => ({
  ...(await orig<typeof import('vue-router')>()),
  useRoute: () => ({ query: routeQuery.value }),
  useRouter: () => ({ push: vi.fn<(url: string) => void>() }),
}))
vi.mock('@/lib/api', () => ({ api: vi.fn<typeof api>() }))
const opts = { global: { stubs: { RouterLink: RouterLinkStub } } }
beforeEach(() => {
  routeQuery.value = {}
  vi.mocked(api)
    .mockReset()
    .mockImplementation(
      async (path) =>
        new Response(
          JSON.stringify(
            String(path).endsWith('browse')
              ? { items: [], nextBefore: null }
              : String(path).endsWith('series')
                ? []
                : String(path).endsWith('preview')
                  ? { html: '<p>OK</p>', warnings: [] }
                  : { url: '/articles/issues/1' },
          ),
        ),
    )
})
describe('native Articles', () => {
  it('shows imports without a Wallabag connection', async () => {
    const wrapper = mount(ArticlesView, opts)
    await flushPromises()
    expect(wrapper.text()).toContain('Import a report')
    expect(api).toHaveBeenCalledTimes(1)
    expect(vi.mocked(api).mock.calls[0]![0]).toBe('/api/v1/articles/browse')
    wrapper.unmount()
  })
  it('filters the issue list by series and preselects the same key when adding an issue', async () => {
    routeQuery.value = { series: 'weekly-tracker' }
    const library = mount(ArticlesView, opts)
    await flushPromises()
    const request = JSON.parse(String(vi.mocked(api).mock.calls[0]?.[1]?.body))
    expect(request).toMatchObject({ seriesKey: 'weekly-tracker', origin: 'native' })
    const link = library.findAllComponents(RouterLinkStub).find((item) => item.text().includes('Import issue'))
    expect(link?.props('to')).toEqual({ name: 'articles', query: { import: '1', series: 'weekly-tracker' } })
    library.unmount()
    routeQuery.value = { import: '1', series: 'weekly-tracker' }
    const form = mount(ArticlesView, opts)
    await flushPromises()
    expect(form.get<HTMLInputElement>('[list="report-series"]').element.value).toBe('weekly-tracker')
    expect(form.get<HTMLInputElement>('input[type=date]').element.required).toBe(true)
    form.unmount()
  })
  it('loads a dropped file even while the series list is pending', async () => {
    let resolveSeries!: (response: Response) => void
    vi.mocked(api).mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveSeries = resolve
      }),
    )
    const form = mount(ReportImport, opts)
    const file = { name: 'issue.md', size: 7, arrayBuffer: async () => new TextEncoder().encode('# Issue').buffer }
    await form.get('form').trigger('drop', { dataTransfer: { files: [file] } })
    await flushPromises()
    resolveSeries(new Response('[]'))
    await flushPromises()
    expect(form.get('[role=status]').text()).toBe('Loaded issue.md')
    expect(form.get<HTMLTextAreaElement>('textarea').element.value).toBe('# Issue')
    form.unmount()
  })
  it.each(['select', 'final', 'all'])('previews and saves the %s transcript selection', async (mode) => {
    const wrapper = mount(ReportImport, opts)
    await flushPromises()
    await wrapper.get('input[type=url]').setValue('https://chatgpt.com/share/test')
    await wrapper.get('textarea').setValue('User: prompt\nAssistant: one\nUser: question\nClaude: two')
    await wrapper.get('select[aria-label="Conversation import"]').setValue(mode)
    if (mode === 'select') await wrapper.get('input[type=checkbox]').setValue(true)
    if (mode === 'final') await wrapper.get('textarea[aria-label="Final answer"]').setValue('edited')
    await wrapper.get('button[type=button]').trigger('click')
    await flushPromises()
    expect(wrapper.find('iframe').exists()).toBe(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const calls = vi.mocked(api).mock.calls
    const preview = JSON.parse(String(calls.at(-2)?.[1]?.body)),
      saved = JSON.parse(String(calls.at(-1)?.[1]?.body))
    expect(saved.body).toBe(preview.body)
    expect(saved.body).toBe(
      mode === 'select' ? 'one' : mode === 'final' ? 'edited' : '## User\n\nprompt\n\n## Assistant\n\none\n\n## User\n\nquestion\n\n## Claude\n\ntwo',
    )
    expect(saved.sourceUrl).toBe('https://chatgpt.com/share/test')
    wrapper.unmount()
  })
})
