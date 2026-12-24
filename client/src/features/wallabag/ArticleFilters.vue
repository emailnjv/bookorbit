<script setup lang="ts">
import { ref, watch } from 'vue'
import type { ArticleFilters } from '@bookorbit/types'
import { request } from './composables/useArticles'
const props = defineProps<{ filters: ArticleFilters }>()
const emit = defineEmits<{ apply: [value: ArticleFilters]; close: [] }>()
const draft = ref<ArticleFilters>({ ...props.filters })
const query = ref('')
const choices = ref<{ id: number; name: string }[]>([])
const error = ref('')
const textFields = { author: 'Author', publisher: 'Publisher', site: 'Source site', tag: 'Tag', language: 'Language' }
const dates = { addedFrom: 'Added from', addedTo: 'Added through', publishedFrom: 'Published from', publishedTo: 'Published through' }
const ranges = { minMinutes: 'Min. minutes', maxMinutes: 'Max. minutes', minProgress: 'Min. progress (%)', maxProgress: 'Max. progress (%)' }
const field = 'mt-1 h-9 w-full min-w-0 rounded-lg border bg-background px-2 text-sm text-foreground'
watch(
  query,
  (value, _, cleanup) => {
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const result = await (await request('collections?q=' + encodeURIComponent(value))).json()
        if (!cancelled) choices.value = result
      } catch {
        error.value = 'Could not load collections'
      }
    }, 150)
    cleanup(() => {
      cancelled = true
      clearTimeout(timer)
    })
  },
  { immediate: true },
)
function apply() {
  const f = Object.fromEntries(Object.entries(draft.value).filter(([, v]) => v != null && v !== ''))
  emit('apply', f)
}
function reset() {
  emit('apply', {})
}
function close() {
  emit('close')
}
</script>
<template>
  <form
    class="mb-3 max-h-[50dvh] shrink-0 overflow-y-auto rounded-xl border bg-card p-4 text-sm shadow-sm"
    @submit.prevent="apply"
    @keydown.esc="close"
  >
    <div class="mb-3 flex items-center gap-3">
      <h2 class="mr-auto font-semibold">Article filters</h2>
      <button type="button" class="text-muted-foreground hover:underline" @click="reset">Reset filters</button
      ><button type="button" @click="close">Cancel</button
      ><button class="rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground">Apply</button>
    </div>
    <div class="grid grid-cols-2 gap-3 text-xs text-muted-foreground md:grid-cols-4 xl:grid-cols-6">
      <label v-for="(label, k) in textFields" :key="k"
        >{{ label }}<input v-model.trim="draft[k]" :class="field" :maxlength="k === 'language' ? 60 : k === 'tag' ? 100 : 500"
      /></label>
      <label>Find collection<input v-model="query" maxlength="150" placeholder="Search by name" :class="field" /></label>
      <label
        >Collection<select v-model="draft.collectionId" :class="field">
          <option :value="undefined">Any collection</option>
          <option v-for="c in choices" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select></label
      >
      <label
        >Highlights<select v-model="draft.highlights" :class="field">
          <option :value="undefined">Any</option>
          <option :value="true">With highlights</option>
          <option :value="false">Without highlights</option>
        </select></label
      >
      <label
        >Preparation status<select v-model="draft.job" :class="field" aria-label="Preparation status">
          <option :value="undefined">Any</option>
          <option value="queued">Queued</option>
          <option value="running">Preparing</option>
          <option value="ready">Ready</option>
          <option value="review">Needs review</option>
          <option value="failed">Failed</option>
          <option value="cancelled">Cancelled</option>
        </select></label
      >
      <label v-for="(label, k) in dates" :key="k">{{ label }}<input v-model="draft[k]" type="date" :class="field" /></label>
      <label v-for="(label, k) in ranges" :key="k"
        >{{ label }}<input v-model.number="draft[k]" type="number" min="0" :max="k.endsWith('Progress') ? 100 : 1000000" :class="field"
      /></label>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
  </form>
</template>
