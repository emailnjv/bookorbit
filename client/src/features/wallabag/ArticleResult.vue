<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import type { LibraryArticle } from '@bookorbit/types'
import ArticleCover from './ArticleCover.vue'
import { stateLabels, type ArticleDisplay } from './composables/useArticleBrowser'
import { readable, readingLabel } from './composables/useArticleDownloads'
const props = defineProps<{ item: LibraryArticle; display: ArticleDisplay; selecting: boolean; selected: boolean; frozen: boolean }>()
const emit = defineEmits<{ select: [item: LibraryArticle]; change: [item: LibraryArticle, action: 'favorite' | 'archive' | 'retry'] }>()
const details = computed(() => ({ name: 'article-details', params: { bookId: props.item.bookId } }))
const reader = computed(() => ({ name: 'reader', params: { bookId: props.item.bookId, fileId: props.item.fileId } }))
const progress = computed(() => Math.round(props.item.progress))
const source = computed(() => props.item.publisher || props.item.source?.site)
const byline = computed(() => props.item.authors?.map((a) => a.name).join(', ') || props.item.source?.authors?.join(', '))
const readLabel = computed(() => readingLabel(props.item))
const state = computed(() => stateLabels[props.item.readingState])
const failedCover = ref<string | null>()
const firstPage = computed(() => props.item.useFirstPage || !props.item.coverUpdatedAt || props.item.coverUpdatedAt === failedCover.value)
function missing() {
  failedCover.value = props.item.coverUpdatedAt
}
const favoriteLabel = computed(() => (props.item.favorite ? 'Remove favorite' : 'Favorite'))
const archiveLabel = computed(() => (props.item.archived ? 'Unarchive' : 'Archive'))
const added = computed(() => new Date(props.item.addedAt).toLocaleDateString())
const preparing = computed(() =>
  props.item.job && props.item.job !== 'ready'
    ? ({ queued: 'Queued', running: 'Preparing', review: 'Review', cancelled: 'Cancelled', failed: 'Failed' } as const)[props.item.job]
    : null,
)
const badge = 'rounded-md bg-background/90 px-1.5 py-0.5 text-[10px] font-semibold text-foreground shadow-sm'
const action = 'inline-flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring'
function select() {
  emit('select', props.item)
}
function archive() {
  emit('change', props.item, 'archive')
}
function favorite() {
  emit('change', props.item, 'favorite')
}
function retry() {
  emit('change', props.item, 'retry')
}
</script>
<template>
  <component
    :is="display.view === 'table' ? 'tr' : 'li'"
    class="group relative min-w-0 [content-visibility:auto]"
    :class="{
      'flex items-center gap-3 border-b py-3': display.view === 'list',
      'border-b hover:bg-muted/40': display.view === 'table',
      'rounded-lg ring-2 ring-primary': selected && selecting,
    }"
  >
    <template v-if="display.view === 'grid'">
      <div class="relative isolate overflow-hidden rounded-md shadow-sm transition-transform group-hover:-translate-y-0.5">
        <ArticleCover :item="item" :compact="display.badges" :external-title="display.title === 'below'" @missing="missing">
          <div
            v-if="display.badges"
            class="absolute inset-x-1.5 flex items-start gap-1"
            :class="firstPage ? 'bottom-2 group-hover:opacity-0 group-focus-within:opacity-0' : 'top-1.5 justify-between'"
          >
            <span v-if="item.favorite" :class="badge" aria-label="Favorite"><AppIcon icon="Star" class="text-primary" :size="14" /></span>
            <span v-if="preparing || item.readingState !== 'unread'" :class="[badge, firstPage ? '' : 'ml-auto']">{{
              preparing || (item.archived ? 'Archived' : progress + '%')
            }}</span>
          </div>
        </ArticleCover>
        <div
          v-if="display.badges && item.readingMinutes && !(firstPage && (preparing || item.readingState !== 'unread'))"
          class="pointer-events-none absolute right-1.5 bottom-2 z-30 transition-opacity group-hover:opacity-0 group-focus-within:opacity-0"
          :class="badge"
        >
          {{ item.readingMinutes }} min
        </div>
        <div v-if="progress > 0" class="pointer-events-none absolute inset-x-0 bottom-0 z-30 h-1 bg-muted">
          <div class="h-full bg-primary" :style="{ width: progress + '%' }" />
        </div>
        <RouterLink
          v-if="!selecting"
          :to="details"
          :aria-label="item.title"
          :title="item.title"
          class="absolute inset-0 z-10 rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
        <label
          v-else
          class="absolute inset-0 z-20 cursor-pointer rounded-md p-2"
          :class="selected ? 'bg-primary/15 ring-2 ring-primary ring-inset' : ''"
          ><input
            type="checkbox"
            :checked="selected"
            :disabled="frozen"
            :aria-label="'Select ' + item.title"
            class="size-5 accent-primary"
            @change="select"
        /></label>
        <div
          class="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-background via-background/90 to-transparent px-2 pt-8 pb-1 text-xs transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
          :class="display.title === 'overlay' && !firstPage ? 'opacity-100' : 'opacity-0'"
        >
          <p
            v-if="!firstPage && display.title !== 'below'"
            class="line-clamp-3 font-semibold wrap-anywhere text-foreground"
            :class="display.badges && item.readingMinutes ? 'mb-6 group-hover:mb-1 group-focus-within:mb-1' : 'mb-1'"
          >
            {{ item.title }}
          </p>
          <p class="hidden truncate pb-1 text-muted-foreground group-hover:block group-focus-within:block">{{ byline || source }}</p>
          <div
            v-if="!selecting"
            class="pointer-events-auto relative z-20 hidden items-center justify-between rounded-full border bg-card p-0.5 group-hover:flex group-focus-within:flex"
          >
            <RouterLink
              v-if="readable(item)"
              :to="reader"
              class="flex h-7 min-w-0 grow items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground"
              >{{ readLabel }}</RouterLink
            >
            <button v-else-if="item.job === 'failed'" class="grow text-primary" @click="retry">Retry</button>
            <button :class="action" :title="favoriteLabel" :aria-label="favoriteLabel" :aria-pressed="item.favorite" @click="favorite">
              <AppIcon icon="Star" :size="15" :class="item.favorite ? 'text-primary' : ''" />
            </button>
            <button :class="action" :title="archiveLabel" :aria-label="archiveLabel" @click="archive">
              <AppIcon :icon="item.archived ? 'ArchiveRestore' : 'Archive'" :size="15" />
            </button>
          </div>
        </div>
      </div>
      <div v-if="display.title === 'below'" class="mt-2 text-[13px] leading-snug">
        <RouterLink :to="details" class="line-clamp-2 font-medium hover:text-primary">{{ item.title }}</RouterLink>
        <p class="truncate text-xs text-muted-foreground">{{ byline || source }}</p>
      </div>
    </template>
    <template v-else>
      <component :is="display.view === 'table' ? 'td' : 'div'" class="min-w-0 grow py-2">
        <div class="flex items-center gap-3">
          <input v-if="selecting" :checked="selected" :aria-label="'Select ' + item.title" type="checkbox" :disabled="frozen" @change="select" />
          <RouterLink :to="details" class="shrink-0" :class="display.view === 'table' ? 'w-9' : 'w-16'" :aria-label="item.title"
            ><ArticleCover :item="item"
          /></RouterLink>
          <div class="min-w-0">
            <RouterLink :to="details" class="line-clamp-2 font-semibold wrap-anywhere hover:text-primary">{{ item.title }}</RouterLink>
            <p class="line-clamp-1 text-xs text-muted-foreground">{{ byline || source }}</p>
            <template v-if="display.view === 'list'">
              <p class="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                <span>{{ source }}</span><span>{{ item.publishedDate }}</span
                ><span>{{ state }} {{ progress ? progress + '%' : '' }}</span
                ><span v-if="item.readingMinutes">{{ item.readingMinutes }} min</span><span v-if="preparing">{{ preparing }}</span>
              </p>
              <p class="mt-1 line-clamp-1 text-xs text-primary">{{ item.tags.map((t) => '#' + t).join(' ') }}</p>
            </template>
          </div>
        </div>
      </component>
      <template v-if="display.view === 'table'"
        ><td>{{ source }}</td>
        <td>{{ added }}</td>
        <td>{{ item.publishedDate }}</td>
        <td>{{ item.readingMinutes ? item.readingMinutes + ' min' : '-' }}</td>
        <td>
          {{ state }} {{ progress }}% <span v-if="preparing">· {{ preparing }}</span>
        </td></template
      >
      <component :is="display.view === 'table' ? 'td' : 'div'">
        <div v-if="!selecting" class="flex items-center justify-end gap-1 max-sm:flex-col">
          <RouterLink v-if="readable(item)" :to="reader" class="rounded-lg bg-primary px-2 py-1 text-xs font-semibold text-primary-foreground">{{
            readLabel
          }}</RouterLink>
          <button v-else-if="item.job === 'failed'" class="text-sm text-primary" @click="retry">Retry</button>
          <button :class="action" :aria-label="favoriteLabel" :aria-pressed="item.favorite" :title="favoriteLabel" @click="favorite">
            <AppIcon icon="Star" :class="item.favorite ? 'text-primary' : ''" />
          </button>
          <button :class="action" :aria-label="archiveLabel" :title="archiveLabel" @click="archive">
            <AppIcon :icon="item.archived ? 'ArchiveRestore' : 'Archive'" />
          </button>
        </div>
      </component>
    </template>
  </component>
</template>
