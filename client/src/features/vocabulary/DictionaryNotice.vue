<script setup lang="ts">
import { Info } from '@lucide/vue'
import type { VocabularyDictionaryNotice } from '@bookorbit/types'

defineProps<{ notices?: VocabularyDictionaryNotice[]; count?: number }>()
const reasons = {
  blocked: 'blocked online requests from this server (HTTP 403).',
  limited: 'temporarily limited requests (HTTP 429).',
  unavailable: 'is temporarily unavailable.',
  index: 'could not be indexed.',
}
function retryTime(date: string) {
  return new Date(date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}
</script>

<template>
  <aside v-if="notices?.length" role="status" class="flex gap-2 rounded-lg border border-border bg-muted/50 p-3 text-sm">
    <Info class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
    <div class="min-w-0 space-y-1">
      <p v-if="count" class="font-medium">{{ count }} {{ count === 1 ? 'definition found' : 'definitions found' }}</p>
      <p v-for="(notice, i) in notices" :key="i" class="break-words">
        <strong>{{ notice.source }}</strong> {{ reasons[notice.reason] }}
        <span v-if="notice.snapshot">A local copy is available for English lookups.</span>
        <span v-if="notice.retryAt" class="text-muted-foreground">Online lookups resume after {{ retryTime(notice.retryAt) }}.</span>
      </p>
    </div>
  </aside>
</template>
