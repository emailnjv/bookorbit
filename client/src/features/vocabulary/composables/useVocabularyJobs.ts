import { onUnmounted, ref, watch } from 'vue'
import type { VocabularyFilter, VocabularyJob, VocabularySelection, VocabularyFormat, VocabularyBulk, VocabularyExport } from '@bookorbit/types'
import { createUuid } from '@/lib/uuid'
import { downloadFromUrl } from '@/lib/download'
import { request, root } from '../vocabulary'

export function useVocabularyJobs(scope: () => VocabularyFilter, done: () => void) {
  const selection = ref<VocabularySelection>(),
    job = ref<VocabularyJob>(),
    action = ref<VocabularyBulk['action'] | 'export'>('export')
  const format = ref<VocabularyFormat>('json'),
    notes = ref(false),
    context = ref(false),
    value = ref('')
  const error = ref(''),
    busy = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false,
    requestId = ''
  watch(action, () => {
    value.value = ''
  })
  watch(scope, () => {
    if (!job.value) selection.value = undefined
  })
  onUnmounted(() => {
    disposed = true
    clearTimeout(timer)
  })
  async function run(fn: () => Promise<void>) {
    if (busy.value) return
    error.value = ''
    busy.value = true
    try {
      await fn()
    } catch (e) {
      error.value = String(e)
    } finally {
      busy.value = false
    }
  }
  function preview() {
    const filter = scope()
    return run(async () => {
      const data = await request<VocabularySelection>('/selections', 'POST', { filter })
      if (filter === scope()) selection.value = data
      requestId = createUuid()
    })
  }
  function path(j: VocabularyJob) {
    return (j.format ? '/exports/' : '/bulk/') + j.id
  }
  function track(next: VocabularyJob) {
    if (disposed) return
    job.value = next
    if (next.state === 'running') timer = setTimeout(poll, 750)
    else if (!next.format) done()
  }
  async function poll() {
    const j = job.value
    if (!j) return
    try {
      const next = await request<VocabularyJob>(path(j))
      if (job.value === j) track(next)
    } catch (e) {
      error.value = String(e)
    }
  }
  function start() {
    const selectionId = selection.value?.id
    if (!selectionId) return
    return run(async () => {
      const payload: VocabularyBulk | VocabularyExport =
        action.value === 'export'
          ? { selectionId, format: format.value, notes: notes.value, context: context.value }
          : { selectionId, action: action.value, requestId, value: value.value || undefined }
      track(await request<VocabularyJob>(action.value === 'export' ? '/exports' : '/bulk', 'POST', payload))
    })
  }
  function download() {
    const j = job.value
    if (j?.format) return run(() => downloadFromUrl(root + path(j) + '/file', 'vocabulary.' + (j.format === 'markdown' ? 'md' : j.format)))
  }
  function close() {
    selection.value = undefined
    job.value = undefined
    error.value = ''
    notes.value = false
    context.value = false
  }
  function cancel() {
    return run(async () => {
      const j = job.value
      if (j) {
        await request(path(j), 'DELETE')
        clearTimeout(timer)
        if (!j.format) done()
      }
      close()
    })
  }
  return { selection, job, action, format, notes, context, value, error, busy, preview, poll, start, download, close, cancel }
}
