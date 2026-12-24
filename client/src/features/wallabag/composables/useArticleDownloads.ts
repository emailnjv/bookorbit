import { computed, onUnmounted, ref, type Ref } from 'vue'
import type { Article, LibraryArticle } from '@bookorbit/types'
import { api } from '@/lib/api'
import { triggerBlobDownload } from '@/lib/download'

export function readingLabel(item: LibraryArticle) {
  return item.readingState === 'inProgress' || (item.progress > 0 && item.progress < 100) ? 'Resume' : 'Read'
}

export function readable(item: Article) {
  return !!item.fileId && (item.epubReady === true || (item.epubReady === undefined && !item.job))
}

export function useArticleDownloads(canDownload: Ref<boolean>, selected: Ref<Article[]>) {
  const downloading = ref(false)
  const message = ref('')
  const available = computed(() => selected.value.filter(readable))
  let stopped = false
  onUnmounted(stopDownloads)
  function stopDownloads() {
    stopped = true
  }
  async function download(items: Article[]) {
    if (!canDownload.value || downloading.value) return
    stopped = false
    downloading.value = true
    let count = 0,
      failed = 0
    try {
      for (const item of items) {
        if (stopped || !canDownload.value) break
        if (!readable(item)) continue
        message.value = 'Downloading ' + (count + failed + 1) + ' of ' + items.length
        try {
          const result = await api('/api/v1/books/files/' + item.fileId + '/download')
          if (!result.ok) throw Error()
          const file = await result.blob()
          if (stopped || !canDownload.value) break
          if (!file.size || /html|json/.test(file.type)) throw Error()
          triggerBlobDownload(file, 'article-' + item.bookId + '.epub')
          count++
        } catch {
          failed++
        }
      }
      message.value =
        (stopped ? 'Stopped. ' : '') +
        count +
        ' of ' +
        items.length +
        ' EPUBs sent to your browser.' +
        (failed ? ' ' + failed + ' failed. Check file access and retry.' : '')
    } finally {
      downloading.value = false
    }
  }
  function exportSelected() {
    return download(available.value)
  }
  function downloadOne(item: Article) {
    return download([item])
  }
  return { message, downloading, downloadOne, exportSelected, stopDownloads, available }
}
