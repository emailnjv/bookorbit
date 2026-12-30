import { createUuid } from '@/lib/uuid'
import { ref, computed, watch, onMounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { REPORT_BYTES, type ReportFormat, type ReportReceipt, type ReportSubmission, type ReportPreview } from '@bookorbit/types'
import { reports, useAction, useSeries, selectedSeries } from './reports'

export interface Message {
  speaker: string
  body: string
  assistant: boolean
}
export function transcript(text: string): Message[] {
  const result: Message[] = []
  try {
    const data = JSON.parse(text)
    const rows = Array.isArray(data) ? data : data?.messages
    if (
      Array.isArray(rows) &&
      rows.every((r) => typeof r?.role === 'string' && typeof r.content === 'string' && /^(assistant|user|claude|chatgpt|human)$/i.test(r.role))
    ) {
      return rows.map((r) => ({ speaker: r.role, assistant: /^(assistant|claude|chatgpt)$/i.test(r.role), body: r.content }))
    }
  } catch {
    /* Plain transcripts use speaker labels. */
  }
  let fenced = false
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*[\x60~]{3}/.test(line)) fenced = !fenced
    const match = !fenced && /^(?:#{1,6}\s+)?(?:\*\*)?(User|You|Human|Assistant|Claude|ChatGPT)(?:\*\*)?(?::(?:\*\*)?|\s+said:|$)\s*(.*)$/i.exec(line)
    if (match) result.push({ speaker: match[1]!, assistant: /^(assistant|claude|chatgpt)$/i.test(match[1]!), body: match[2] ?? '' })
    else if (result.length) result[result.length - 1]!.body += '\n' + line
  }
  return result.map((r) => ({ ...r, body: r.body.trim() })).filter((r) => r.body)
}
export function useReportImport() {
  const route = useRoute(),
    router = useRouter()
  const action = useAction(),
    choices = useSeries(action)
  const filename = ref(''),
    title = ref(''),
    source = ref('Manual'),
    format = ref<ReportFormat>('markdown'),
    body = ref(''),
    sourceUrl = ref(''),
    key = ref(route.query.correct ? '' : (selectedSeries(route.query.series) ?? '')),
    date = ref(''),
    seriesName = ref('')
  const preview = ref<ReportPreview>(),
    delivery = ref(createUuid())
  const mode = ref<'document' | 'select' | 'final' | 'all'>('document')
  const selected = ref<number[]>([]),
    last = ref('')
  const messages = computed(() => transcript(body.value))
  const replies = computed(() => messages.value.filter((r) => r.assistant))
  const issueId = computed(() => Number(route.query.correct) || undefined)
  const content = computed(() => {
    if (mode.value === 'select')
      return replies.value
        .filter((_, index) => selected.value.includes(index))
        .map((r) => r.body)
        .join('\n\n')
    if (mode.value === 'final') return last.value
    if (mode.value === 'all') return messages.value.map((m) => '## ' + m.speaker + '\n\n' + m.body).join('\n\n')
    return body.value
  })
  watch(
    replies,
    (items) => {
      selected.value = []
      last.value = items.at(-1)?.body ?? ''
    },
    { flush: 'sync' },
  )
  const chosenFormat = computed(() => (mode.value === 'document' ? format.value : 'markdown'))
  watch(
    [content, chosenFormat, sourceUrl],
    () => {
      preview.value = undefined
    },
    { flush: 'sync' },
  )
  watch(
    [content, chosenFormat, sourceUrl, title, source, key, date, seriesName],
    () => {
      delivery.value = createUuid()
    },
    { flush: 'sync' },
  )
  function read(file?: File) {
    if (!file) return
    return action.run(async () => {
      if (!/\.(md|markdown|html?)$/i.test(file.name) || file.size > REPORT_BYTES) throw new Error('Choose a Markdown or HTML file up to 512 KiB.')
      const value = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      if (!value.trim() || value.includes('\0')) throw new Error('Choose a nonempty UTF-8 document.')
      format.value = /\.html?$/i.test(file.name) ? 'html' : 'markdown'
      body.value = value
      mode.value = 'document'
      filename.value = file.name
      title.value = file.name.replace(/\.[^.]+$/, '')
    })
  }
  function choose(event: Event) {
    const input = event.target as HTMLInputElement
    void read(input.files?.[0])
    input.value = ''
  }
  function drop(event: DragEvent) {
    void read(event.dataTransfer?.files[0])
  }
  function inspect() {
    return action.run(async () => {
      if (mode.value !== 'document' && !content.value.trim()) throw new Error('Select at least one reply or edit the final answer.')
      const data = await reports<ReportPreview>('preview', 'POST', {
        body: content.value || undefined,
        format: chosenFormat.value,
        sourceUrl: sourceUrl.value || undefined,
      })
      if (data.body) {
        body.value = data.body
        format.value = data.format ?? 'html'
      }
      if (!title.value) title.value = data.title || content.value.match(/^#\s+(.+)$/m)?.[1] || ''
      preview.value = data
    })
  }
  function save() {
    return action.run(async () => {
      if (!preview.value || !content.value.trim()) throw new Error('Preview the report first.')
      const dto: ReportSubmission = {
        title: title.value,
        source: source.value,
        body: content.value,
        format: chosenFormat.value,
        deliveryId: delivery.value,
        sourceUrl: sourceUrl.value || undefined,
        issueId: issueId.value,
        seriesKey: key.value || undefined,
        issueDate: date.value || undefined,
        seriesName: key.value ? seriesName.value || undefined : undefined,
      }
      const receipt = await reports<ReportReceipt>('import', 'POST', dto)
      await router.push(receipt.url)
    })
  }
  onMounted(async () => {
    if (route.query.draft) {
      await action.run(async () => {
        const draft = await reports<{ body: string | null; sourceUrl: string | null }>(
          'drafts/' + encodeURIComponent(String(route.query.draft)) + '/open',
          'POST',
        )
        sourceUrl.value = draft.sourceUrl ?? ''
        body.value = draft.body ?? ''
        if (replies.value.length) mode.value = 'final'
      })
    }
    try {
      await choices.loadSeries()
    } catch {
      action.error.value ||= 'Could not load the series list. You can still enter a series key or save a standalone article.'
    }
  })
  return {
    ...action,
    ...choices,
    filename,
    title,
    source,
    format,
    body,
    sourceUrl,
    key,
    date,
    seriesName,
    preview,
    mode,
    selected,
    last,
    replies,
    issueId,
    choose,
    drop,
    inspect,
    save,
  }
}
