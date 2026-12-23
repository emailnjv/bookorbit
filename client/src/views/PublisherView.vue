<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import type { BookCard, BookSelectionPayload, BooksPage } from '@bookorbit/types'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import BookCoverImage from '@/features/book/components/BookCoverImage.vue'
import AddToCollectionSheet from '@/features/collection/components/AddToCollectionSheet.vue'

const route = useRoute()
const { t } = useI18n()
const publisher = computed(() => (typeof route.query.name === 'string' ? route.query.name : ''))
const contentType = ref<'all' | 'article' | 'book'>('all')
const items = ref<BookCard[]>([])
const total = ref(0)
const page = ref(0)
const busy = ref(false)
const failed = ref(false)
const addOpen = ref(false)
const selection = computed<BookSelectionPayload>(() => ({
  query: {
    contentType: contentType.value,
    filter: { type: 'group', join: 'AND', rules: [{ type: 'rule', field: 'publisher', operator: 'eq', value: publisher.value }] },
  },
}))
const retry = ref(0)
function loadMore() {
  if (failed.value) retry.value++
  else page.value++
}
function openCollections() {
  addOpen.value = true
}
watch([publisher, contentType], () => {
  page.value = 0
  total.value = 0
  items.value = []
  addOpen.value = false
})
watch(
  [publisher, contentType, page, retry],
  async ([name, kind, index], _, cleanup) => {
    const controller = new AbortController()
    cleanup(() => controller.abort())
    busy.value = true
    failed.value = false
    try {
      const res = await api(`/api/v1/books/publisher/query?name=${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ contentType: kind, sort: [{ field: 'title', dir: 'asc' }], pagination: { page: index, size: 40 } }),
      })
      if (!res.ok) throw new Error(String(res.status))
      const data: BooksPage = await res.json()
      if (controller.signal.aborted) return
      total.value = data.total
      items.value = index === 0 ? data.items : [...items.value, ...data.items]
    } catch {
      if (!controller.signal.aborted) failed.value = true
    } finally {
      if (!controller.signal.aborted) busy.value = false
    }
  },
  { immediate: true },
)
</script>
<template>
  <main class="mx-auto w-full max-w-5xl overflow-y-auto p-6" :aria-busy="busy">
    <p class="text-sm text-muted-foreground">{{ t('book.detail.details.publisher') }}</p>
    <h1 class="mb-5 text-2xl font-semibold">{{ publisher }}</h1>
    <div class="mb-5 flex flex-wrap items-center gap-3">
      <select v-model="contentType" class="rounded-md border bg-background p-2 text-sm" :aria-label="t('discovery.type')">
        <option v-for="kind in ['all', 'book', 'article']" :key="kind" :value="kind">{{ t(`discovery.${kind}`) }}</option>
      </select>
      <span v-if="!busy && !failed" class="text-sm text-muted-foreground">{{ t('discovery.total', { total }) }}</span>
      <Button v-if="total" variant="outline" @click="openCollections">{{ t('book.actions.addToCollection') }}</Button>
    </div>
    <ul class="grid gap-3 sm:grid-cols-2">
      <li v-for="item in items" :key="item.id" class="min-w-0">
        <RouterLink :to="{ name: 'book-detail', params: { bookId: item.id } }" class="flex items-center gap-4 rounded-lg border p-3 hover:bg-muted">
          <BookCoverImage
            :book-id="item.id"
            type="thumbnail"
            :version="item.coverVersion"
            class="h-20 w-14 shrink-0 rounded-sm bg-muted object-cover"
            alt=""
          />
          <div class="min-w-0">
            <p class="text-xs text-primary">{{ t(item.contentType === 'article' ? 'discovery.articleLabel' : 'discovery.bookLabel') }}</p>
            <p class="truncate font-medium">{{ item.title || t('book.untitled') }}</p>
            <p class="truncate text-sm text-muted-foreground">{{ item.authors.join(', ') }}</p>
          </div>
        </RouterLink>
      </li>
    </ul>
    <p v-if="failed" role="alert" class="mt-4">{{ t('discovery.failed') }}</p>
    <Button v-if="failed || items.length < total" class="mt-4" :disabled="busy" @click="loadMore">{{
      t(failed ? 'discovery.retry' : 'discovery.loadMore')
    }}</Button>
    <AddToCollectionSheet v-model:open="addOpen" :selection-payload="selection" :selected-count="total" />
  </main>
</template>
