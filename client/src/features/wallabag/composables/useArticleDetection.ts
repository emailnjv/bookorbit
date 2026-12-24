import { onUnmounted, ref } from 'vue'
import type { ArticleDetectionPage, ArticleDetectionItem } from '@bookorbit/types'
import { api } from '@/lib/api'

const reasons: Record<string, string> = {
  off: 'Paused. An administrator can enable Article author detection in AI settings.',
  'slot-empty': 'Paused until the Vision model is configured.',
  budget: 'Paused by a monthly AI budget or build limit. In AI settings under Spending, check both Server-wide builds and Article author detection.',
  quota: 'Waiting for provider quota.',
  user: 'Paused in AI jobs.',
  'over-estimate': 'Review the estimate in AI jobs to continue.',
  'provider-auth': 'Check the provider connection in AI settings.',
  'provider-down': 'Waiting for the provider.',
  'model-missing': 'The selected Vision model is unavailable.',
  running: 'Scanning saved evidence.',
  queued: 'Waiting for the scheduled scan.',
}
export const statusLabel = (item: ArticleDetectionItem) =>
  item.state === 'unknown'
    ? 'No reliable author credit found.'
    : item.state === 'review'
      ? 'Check this credit before approving.'
      : (reasons[item.reason ?? 'queued'] ?? 'Check AI jobs for a failed or interrupted scan.')

async function request(path: string, method = 'GET', body?: unknown) {
  const res = await api('/api/v1/wallabag/detection' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? 'Could not check authors.')
  return res
}
export function useArticleDetection(bookId: number | undefined, changed: () => void) {
  const page = ref<ArticleDetectionPage>({ items: [], more: false }),
    busy = ref(false),
    message = ref(''),
    open = ref(false),
    draft = ref<Record<string, string>>({})
  const cursors = ref<number[]>([0])
  let stopped = false
  onUnmounted(() => {
    stopped = true
  })
  async function run(fn: () => Promise<void>) {
    if (busy.value) return
    busy.value = true
    message.value = ''
    try {
      await fn()
    } catch (e) {
      message.value = (e as Error).message
    } finally {
      busy.value = false
    }
  }
  async function load() {
    page.value = await (await request(bookId ? '?bookId=' + bookId : '?after=' + cursors.value.at(-1))).json()
    for (const row of page.value.items) {
      if (row.state !== 'queued') draft.value[row.key] ??= row.names.join('\n')
    }
    open.value = true
  }
  function browse(direction = 0) {
    return run(async () => {
      if (direction > 0) cursors.value.push(page.value.items.at(-1)!.bookId)
      if (direction < 0) cursors.value.pop()
      await load()
    })
  }
  function scan(id: number, source: 'saved' | 'webpage') {
    if (
      source === 'webpage' &&
      !window.confirm(
        'Fetch this article’s original webpage once? The site will receive a request from BookOrbit. Only relevant excerpts and the opening paragraph may go to the configured AI provider.',
      )
    )
      return
    return run(async () => {
      await request('/' + id + '/' + source, 'POST')
      await load()
      if (!page.value.items.length) message.value = 'No new evidence. Previous decisions are preserved.'
    })
  }
  function bulk() {
    return run(async () => {
      let after: number | null = 0,
        total = 0,
        failures = 0
      stopped = false
      while (after !== null && !stopped) {
        const result: { count: number; failed: number; after: number | null } = await (await request('/missing?after=' + after, 'POST')).json()
        after = result.after
        total += result.count
        failures += result.failed
        message.value = 'Checked ' + total + ' articles for missing authors. ' + failures + ' failed.'
      }
      if (stopped) message.value += ' Stopped adding scans. Already queued jobs can continue.'
      cursors.value = [0]
      await load()
    })
  }
  function review(row: ArticleDetectionItem, action: 'approve' | 'reject') {
    return run(async () => {
      const names =
        action === 'approve'
          ? (draft.value[row.key] ?? '')
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined
      await request('/' + row.bookId + '/review', 'POST', { action, key: row.key, names })
      await load()
      changed()
      message.value = action === 'approve' ? 'Authors approved and locked.' : 'Suggestion rejected.'
    })
  }
  return {
    page,
    busy,
    message,
    draft,
    open,
    cursors,
    scan,
    bulk,
    browse,
    review,
    stop: () => {
      stopped = true
    },
  }
}
