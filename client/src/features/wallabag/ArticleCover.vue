<script setup lang="ts">
import { computed, ref } from 'vue'
import type { LibraryArticle } from '@bookorbit/types'
const props = defineProps<{ item: LibraryArticle; compact?: boolean; externalTitle?: boolean }>()
const emit = defineEmits<{ missing: [] }>()
const src = computed(() =>
  !props.item.useFirstPage && props.item.coverUpdatedAt
    ? '/api/v1/books/' + props.item.bookId + '/thumbnail?t=' + encodeURIComponent(props.item.coverUpdatedAt)
    : '',
)
const failed = ref('')
function fallback() {
  failed.value = src.value
  emit('missing')
}
</script>
<template>
  <div aria-hidden="true" class="@container relative aspect-2/3 w-full overflow-hidden rounded-md bg-muted shadow-md">
    <img v-if="src && src !== failed" :src="src" alt="" loading="lazy" decoding="async" class="size-full object-cover" @error="fallback" />
    <div
      v-else
      class="flex size-full flex-col overflow-hidden border border-border bg-background p-[8%] text-foreground dark:bg-foreground dark:text-background"
      :class="compact ? 'pb-[21%]' : ''"
    >
      <div class="mb-[7%] shrink-0 truncate border-y border-current/40 py-[3%] text-[5.8cqw] leading-snug font-bold tracking-wider uppercase">
        {{ item.source?.site || item.publisher || 'Article' }}
      </div>
      <h3
        v-if="!externalTitle || !item.firstPage"
        class="mb-[7%] line-clamp-5 shrink-0 font-serif text-[10cqw] leading-[1.1] font-bold text-pretty wrap-anywhere"
      >
        {{ item.title }}
      </h3>
      <p v-if="item.firstPage" class="min-h-0 overflow-hidden mask-b-from-85% font-serif text-[6.8cqw] leading-snug wrap-anywhere opacity-85">
        {{ item.firstPage }}
      </p>
      <p v-else class="mt-auto text-[7cqw] opacity-75">
        {{ item.previewPending ? 'Preview pending' : item.epubReady ? 'Preview unavailable' : item.job }}
      </p>
    </div>
    <slot />
  </div>
</template>
