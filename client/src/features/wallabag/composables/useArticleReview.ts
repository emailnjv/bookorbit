import { computed, onMounted, ref } from 'vue'
import type { ArticleReplacement } from '@bookorbit/types'
import { request } from './useArticles'

export function useArticleReview(bookId: number, changed: () => void) {
  const preview = ref<ArticleReplacement>()
  const choices = ref<Record<number, number>>({})
  const resumeAt = ref<number>()
  const error = ref('')
  const busy = ref(false)
  const path = 'articles/' + bookId + '/'
  const points = computed(() => Array.from(preview.value?.text ?? ''))
  const unavailable = computed(() => !preview.value || preview.value.blocked || preview.value.positions.some((p) => !p.matches.length))
  const ready = computed(() => {
    const data = preview.value
    if (!data || !data.token || unavailable.value) return false
    if (data.resume && data.resume.matched === null && resumeAt.value === undefined) return false
    return data.positions.every((p) => p.matches.length === 1 || p.matches.some((at) => at === choices.value[p.id]))
  })
  const resume = computed(() => resumeAt.value ?? preview.value?.resume?.matched)
  function context(at: number, quote = '') {
    const end = at + Array.from(quote).length
    return points.value.slice(Math.max(at - 64, 0), at).join('') + ' ▸ ' + points.value.slice(at, end + 64).join('')
  }
  function selectResume(event: Event) {
    const area = event.currentTarget as HTMLTextAreaElement
    const at = Array.from(area.value.slice(0, area.selectionStart)).length
    if (at >= 0 && at < points.value.length) resumeAt.value = at
  }
  async function load() {
    if (busy.value) return
    busy.value = true
    error.value = ''
    choices.value = {}
    resumeAt.value = undefined
    preview.value = undefined
    try {
      preview.value = await (await request(path + 'preview')).json()
    } catch {
      error.value = 'The preview is unavailable. Refresh the comparison or defer this review.'
    } finally {
      busy.value = false
    }
  }
  onMounted(load)
  async function decide(action: 'cancel' | 'accept') {
    const data = preview.value
    if (busy.value || !data || (action === 'accept' && !ready.value)) return
    busy.value = true
    try {
      const payload =
        action === 'accept'
          ? {
              token: data.token,
              choices: data.positions.filter((p) => p.matches.length > 1).map((p) => ({ id: p.id, at: choices.value[p.id] })),
              resumeAt: resumeAt.value,
            }
          : undefined
      await request(path + action, 'POST', payload)
      changed()
    } catch {
      error.value = 'Could not apply this decision. Refresh to check for newer reading activity before trying again.'
      preview.value = undefined
    } finally {
      busy.value = false
    }
  }
  function accept() {
    return decide('accept')
  }
  function cancel() {
    return decide('cancel')
  }
  return { preview, choices, resume, context, busy, error, load, ready, unavailable, selectResume, accept, cancel }
}
