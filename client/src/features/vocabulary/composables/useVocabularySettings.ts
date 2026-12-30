import { onMounted, onUnmounted, ref, computed } from 'vue'
import { Permission, type VocabularySettings, type VocabularyProgress, type VocabularyDictionary } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { api } from '@/lib/api'
import { request, root, params, useVocabularyAccess } from '../vocabulary'
interface ResponseData {
  settings: VocabularySettings
  dictionaries: VocabularyDictionary[]
}
export function useVocabularySettings(manageShared = false) {
  const allowed = useVocabularyAccess()
  const { hasPermission } = usePermissions()
  const admin = computed(() => hasPermission(Permission.ManageAppSettings))
  const settings = ref<VocabularySettings>()
  const dictionaries = ref<VocabularyDictionary[]>([])
  const progress = ref<VocabularyProgress>()
  const files = ref<HTMLInputElement>()
  const language = ref(''),
    shared = ref(manageShared),
    busy = ref(false),
    notice = ref(''),
    error = ref('')
  let timer: ReturnType<typeof setInterval> | undefined
  const ordered = computed(() => {
    if (manageShared) return dictionaries.value.filter((d) => d.scope === 'shared')
    const order = settings.value?.order ?? []
    const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : 999)
    return [...dictionaries.value].sort((a, b) => rank(a.id) - rank(b.id))
  })
  const noSource = computed(() => !ordered.value.some((s) => s.ready && !settings.value?.disabled.includes(s.id)))
  async function execute(fn: () => Promise<void>) {
    if (busy.value) return
    busy.value = true
    notice.value = ''
    error.value = ''
    try {
      await fn()
    } catch (e) {
      error.value = String(e)
    } finally {
      busy.value = false
    }
  }
  async function poll() {
    if (document.hidden || !allowed.value) return
    progress.value = await request<VocabularyProgress>('/settings/progress')
  }
  function apply(data: ResponseData) {
    settings.value = data.settings
    dictionaries.value = data.dictionaries
  }
  async function load() {
    if (!allowed.value || (manageShared && !admin.value)) return
    await execute(async () => {
      const data = await request<ResponseData>('/settings')
      apply(data)
      language.value = data.settings.defaultLanguage
      await poll()
    })
  }
  onMounted(() => {
    void load()
    timer = setInterval(() => {
      if (!busy.value && allowed.value && !document.hidden) {
        if (dictionaries.value.some((d) => !d.ready && !d.error)) void updateSources().catch(() => undefined)
        else if (progress.value?.queued) void poll().catch(() => undefined)
      }
    }, 4000)
  })
  onUnmounted(() => clearInterval(timer))
  function save() {
    return execute(async () => {
      apply(await request<ResponseData>('/settings', 'PUT', settings.value))
      notice.value = 'Vocabulary settings saved.'
      await poll()
    })
  }
  function toggle(id: string) {
    const p = settings.value
    if (p) p.disabled = p.disabled.includes(id) ? p.disabled.filter((i) => i !== id) : [...p.disabled, id]
  }
  function move(i: number, delta: number) {
    const order = ordered.value.map((d) => d.id)
    order.splice(i + delta, 0, ...order.splice(i, 1))
    if (settings.value) settings.value.order = order
  }
  async function updateSources() {
    dictionaries.value = (await request<ResponseData>('/settings')).dictionaries
    await poll()
  }
  function install() {
    return execute(async () => {
      const selected = files.value?.files
      if (!selected?.length || !language.value) throw new Error('Select a dictionary language and the matching StarDict files.')
      const form = new FormData()
      for (const file of selected) form.append('files', file)
      const res = await api(root + '/settings/' + (shared.value ? 'shared' : 'dictionaries') + params({ language: language.value }), {
        method: 'POST',
        body: form,
      })
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message || 'Dictionary import failed.')
      if (files.value) files.value.value = ''
      await updateSources()
      notice.value = 'Dictionary uploaded. Indexing continues in the background.'
    })
  }
  function remove(d: VocabularyDictionary) {
    if (!window.confirm('Remove ' + d.name + (d.scope === 'shared' ? ' for all readers' : '') + '? Saved meanings will remain.')) return
    return execute(async () => {
      await request('/settings/' + (d.scope === 'shared' ? 'shared' : 'dictionaries') + '/' + d.id, 'DELETE')
      if (settings.value) {
        settings.value.order = settings.value.order.filter((id) => id !== d.id)
        settings.value.disabled = settings.value.disabled.filter((id) => id !== d.id)
      }
      await updateSources()
    })
  }
  function process(action: string) {
    return execute(async () => {
      progress.value = await request<VocabularyProgress>('/settings/processing', 'POST', { action })
    })
  }
  function cancel() {
    return process('cancel')
  }
  function retry() {
    return process('retry')
  }
  function resume() {
    return process('resume')
  }
  function refresh() {
    return execute(poll)
  }
  return {
    allowed,
    admin,
    settings,
    files,
    ordered,
    noSource,
    progress,
    busy,
    notice,
    error,
    language,
    shared,
    load,
    save,
    toggle,
    move,
    install,
    remove,
    cancel,
    retry,
    resume,
    refresh,
  }
}
