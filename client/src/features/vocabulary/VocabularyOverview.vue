<script setup lang="ts">
import { computed } from 'vue'
import type { VocabularyOverview, VocabularyGroup } from '@bookorbit/types'

const props = defineProps<{ stats: VocabularyOverview; timezone: string; groupPage: number; archived: boolean }>()
const grain = defineModel<'day' | 'week' | 'month'>('grain', { required: true })
const emit = defineEmits<{
  drill: [values: Record<string, string>]
  group: [key: string, row: VocabularyGroup]

  more: []
  back: []
}>()
const metrics = computed(() => {
  const s = props.stats
  return [
    { label: props.archived ? 'Archived words' : 'Active words', count: s.acquired ?? s.total, filter: {} },
    { label: 'Meanings', count: s.total, filter: {} },
    { label: 'Encounters', count: s.encounters ?? 0, filter: {} },
    { label: 'Archived', count: s.archived, filter: { archived: 'true' } },
    { label: 'With a definition', count: s.defined, filter: { issue: 'defined' }, coverage: true },
    { label: 'With context', count: s.context, filter: { issue: 'context' }, coverage: true },
    { label: 'Confirmed source', count: s.matched, filter: { issue: 'matched' }, coverage: true },
    { label: 'Missing definition', count: s.total - s.defined, filter: { issue: 'undefined' } },
    { label: 'Unmatched', count: s.total - s.matched, filter: { issue: 'unmatched' } },
    { label: 'Ambiguous titles', count: s.ambiguous, filter: { issue: 'ambiguous' } },
    { label: 'Unknown language', count: s.unknown, filter: { issue: 'unknown' } },
    { label: 'Possible duplicates', count: s.duplicates, filter: { issue: 'duplicates' } },
    { label: 'Missing on device', count: s.missing, filter: { issue: 'missing' } },
  ] as { label: string; count: number; filter: Record<string, string>; coverage?: boolean }[]
})
const names = { days: 'Added to BookOrbit', languages: 'Language', books: 'Book or article', tags: 'Tag', devices: 'Device' }
function more() {
  emit('more')
}
function back() {
  emit('back')
}
</script>
<template>
  <div class="space-y-5 text-sm">
    <div class="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-4">
      <button
        v-for="card in metrics"
        :key="card.label"
        class="rounded-xl border border-border bg-card p-4 text-left hover:border-primary"
        @click="emit('drill', card.filter)"
      >
        <span class="block text-muted-foreground">{{ card.label }}</span>
        <strong class="text-2xl tabular-nums">{{ card.count.toLocaleString() }}</strong>
        <span v-if="card.coverage && stats.total" class="ml-2 text-primary">{{ Math.round((100 * card.count) / stats.total) }}%</span>
      </button>
    </div>
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-muted-foreground">Words can belong to several groups. Dates use {{ timezone }}.</p>
      <select v-model="grain" aria-label="Growth interval" class="rounded-md border border-input bg-card p-2">
        <option value="day">Daily</option>
        <option value="week">Weekly</option>
        <option value="month">Monthly</option>
      </select>
    </div>
    <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      <section v-for="(rows, k) in stats.groups" :key="k" class="rounded-xl border border-border bg-card p-4">
        <h3 class="mb-2 font-semibold">{{ names[k] }}</h3>
        <p v-if="!rows.length" class="text-muted-foreground">No results</p>
        <table class="w-full table-fixed" :aria-label="names[k]">
          <tbody>
            <tr v-for="row in rows" :key="row.value" class="border-b border-border last:border-0">
              <td>
                <button class="w-full truncate py-2 text-left text-primary hover:underline" :title="row.label" @click="emit('group', k, row)">
                  {{ row.label || 'Unknown' }}
                </button>
              </td>
              <td class="w-16 text-right tabular-nums">{{ row.count }}</td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>
    <div v-if="groupPage || stats.hasMore" class="flex gap-4 text-primary">
      <button :disabled="!groupPage" @click="back">Previous groups</button><button :disabled="!stats.hasMore" @click="more">More groups</button>
    </div>
  </div>
</template>
