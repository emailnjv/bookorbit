<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import { articleActions, Permission, type ArticleBulkChange, type LibraryArticle } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import type { useArticleSelection } from './composables/useArticleSelection'
import { request } from './composables/useArticles'
const props = defineProps<{ selection: ReturnType<typeof useArticleSelection>; items: LibraryArticle[]; total: number }>()
const { selectionId, count, running, loaded, matching, selected, apply, download, clear, pending, retry } = props.selection
const { hasPermission, isDemoRestrictedAccount } = usePermissions()
const action = ref<ArticleBulkChange['action']>('archive')
const labels = {
  archive: 'Archive',
  unarchive: 'Unarchive',
  favorite: 'Favorite',
  unfavorite: 'Remove favorite',
  addTags: 'Add tags',
  removeTags: 'Remove tags',
  addCollections: 'Add to collections',
  removeCollections: 'Remove from collections',
}
const tagText = ref('')
const tags = computed(() => [
  ...new Set(
    tagText.value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  ),
])
const collectionIds = ref<number[]>([])
const collectionQuery = ref('')
const choices = ref<{ id: number; name: string }[]>([])
const error = ref('')
const allLoaded = computed(() => props.items.length > 0 && props.items.every(selected))
const forTags = computed(() => action.value.endsWith('Tags'))
const forCollections = computed(() => action.value.endsWith('Collections'))
const valid = computed(
  () => count.value > 0 && (!forTags.value || tags.value.length > 0) && (!forCollections.value || collectionIds.value.length > 0),
)
const button = 'rounded-lg border bg-background px-2.5 py-1.5 text-sm hover:bg-muted disabled:opacity-50'
function selectLoaded() {
  loaded(props.items)
}
function submit() {
  if (!valid.value || !window.confirm(`${labels[action.value]} · ${count.value} selected. Apply changes to eligible articles?`)) return
  const change: ArticleBulkChange = { action: action.value }
  if (forTags.value) change.tags = tags.value
  if (forCollections.value) change.collectionIds = collectionIds.value
  void apply(change)
}
watch([forCollections, collectionQuery], ([show, q], _, cleanup) => {
  if (!show) return
  let cancelled = false
  const timer = setTimeout(async () => {
    try {
      const result = await (await request('collections?q=' + encodeURIComponent(q))).json()
      if (!cancelled) choices.value = result
    } catch {
      error.value = 'Unable to load collections'
    }
  }, 150)
  cleanup(() => {
    cancelled = true
    clearTimeout(timer)
  })
})
</script>
<template>
  <div class="mb-3 max-h-[36dvh] shrink-0 overflow-auto rounded-xl border border-primary/40 bg-card px-3 py-2 text-sm">
    <fieldset :disabled="running" class="flex flex-wrap items-center gap-2">
      <strong>{{ count }} selected</strong>
      <template v-if="!pending">
        <button v-if="!selectionId" :class="button" @click="selectLoaded">{{ allLoaded ? 'Deselect loaded' : 'Select all loaded' }}</button>
        <button v-if="!selectionId && allLoaded && count < total" class="font-medium text-primary hover:underline" @click="matching">
          Select all {{ total }} matching articles
        </button>
        <span v-if="selectionId" class="text-muted-foreground">Selection frozen</span>
        <template v-if="!isDemoRestrictedAccount">
          <select v-model="action" aria-label="Bulk action" :class="button">
            <option v-for="value in articleActions" :key="value" :value="value">{{ labels[value] }}</option>
          </select>
          <input v-if="forTags" v-model="tagText" placeholder="Tags, separated by commas" aria-label="Tags" :class="button" />
          <button
            class="rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground disabled:opacity-50"
            :disabled="!valid"
            @click="submit"
          >
            Apply
          </button>
          <button v-if="hasPermission(Permission.LibraryDownload)" :class="button" :disabled="!count" @click="download">Download ZIP</button>
        </template>
        <div v-if="forCollections" class="flex w-full flex-wrap items-center gap-3">
          <input v-model="collectionQuery" placeholder="Find collections" aria-label="Find collections" maxlength="150" :class="button" />
          <label v-for="c in choices" :key="c.id" class="flex items-center gap-1"
            ><input v-model="collectionIds" type="checkbox" :value="c.id" />{{ c.name }}</label
          >
          <span>{{ collectionIds.length }} collections selected</span>
        </div>
      </template>
      <button v-else-if="!running" :class="button" @click="retry">Retry {{ labels[pending.change.action] }}</button>
      <button class="ml-auto text-muted-foreground hover:underline" @click="clear">Cancel</button>
    </fieldset>
    <p v-if="error" role="alert">{{ error }}</p>
  </div>
</template>
