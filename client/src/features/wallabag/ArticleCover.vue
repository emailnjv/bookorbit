<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Article } from '@bookorbit/types'
const props = defineProps<{ item: Article }>()
const src = computed(() =>
  props.item.coverUpdatedAt ? '/api/v1/books/' + props.item.bookId + '/thumbnail?t=' + encodeURIComponent(props.item.coverUpdatedAt) : '',
)
const failed = ref('')
function fallback() {
  failed.value = src.value
}
</script>
<template>
  <div aria-hidden="true" class="aspect-[3/4] shrink-0 overflow-hidden rounded-lg bg-muted">
    <img v-if="src && src !== failed" :src="src" alt="" loading="lazy" class="size-full object-contain" @error="fallback" />
    <div v-else class="flex size-full flex-col justify-between border-l-4 border-primary/60 bg-primary/10 p-[10%] text-primary">
      <p class="line-clamp-5 font-serif text-lg leading-tight font-semibold break-words">{{ item.title }}</p>
      <p class="line-clamp-2 text-xs break-all">{{ item.publisher || item.source?.site }}</p>
    </div>
  </div>
</template>
