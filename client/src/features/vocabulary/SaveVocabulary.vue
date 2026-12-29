<script setup lang="ts">
import { ref, watch } from 'vue'
import type { VocabularyEntry } from '@bookorbit/types'
import { blankWord, request, useVocabularyAccess } from './vocabulary'

const props = defineProps<{ term: string; language: string; bookId?: number }>()
const allowed = useVocabularyAccess()
const status = ref('')
watch(
  () => props.term,
  () => {
    status.value = ''
  },
)
async function save() {
  const term = props.term
  status.value = 'Saving...'
  try {
    await request<VocabularyEntry>('', 'POST', { ...blankWord(term, props.language), bookId: props.bookId })
    if (term === props.term) status.value = 'Saved to Vocabulary'
  } catch {
    if (term === props.term) status.value = 'Retry saving word'
  }
}
</script>
<template>
  <button
    v-if="allowed"
    type="button"
    class="w-full border-t border-border p-3 text-left text-xs font-medium text-primary hover:bg-muted disabled:text-muted-foreground"
    :disabled="!!status && !status.startsWith('Retry')"
    @click="save"
  >
    {{ status || 'Save to Vocabulary' }}
  </button>
</template>
