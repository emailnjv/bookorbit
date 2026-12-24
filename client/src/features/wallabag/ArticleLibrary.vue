<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import { articleStates, articleSorts, type ArticlePage, type LibraryArticle } from '@bookorbit/types'
import { useElementSize } from '@vueuse/core'
import AppIcon from '@/components/AppIcon.vue'
import BrowseHeader from '@/components/browse-header/BrowseHeader.vue'
import BrowseViewControls from '@/components/browse-header/BrowseViewControls.vue'
import BrowseSortControl from '@/components/browse-header/BrowseSortControl.vue'
import BrowseSearchField from '@/components/browse-header/BrowseSearchField.vue'
import { barButton, barDivider, barIconButton, facetChip, outlineButton } from '@/components/browse-header/browse-header'
import ArticleDetection from './ArticleDetection.vue'
import ArticleSelectionBar from './ArticleSelectionBar.vue'
import ArticleFilters from './ArticleFilters.vue'
import ArticleResult from './ArticleResult.vue'
import { useArticleBrowser, sortLabels, stateLabels } from './composables/useArticleBrowser'
const props = defineProps<{ status: NonNullable<ArticlePage['status']>; busy: boolean }>()
const emit = defineEmits<{ sync: []; toggleJobs: []; retryJobs: []; refresh: [] }>()
const {
  prefs,
  q,
  page,
  loading,
  error,
  sortLabel,
  offset,
  total,
  size,
  viewport,
  letters,
  advanced,
  state,
  selection,
  filtersOpen,
  reviewing,
  go,
  previous,
  next,
  setState,
  toggleFavorites,
  toggleFilters,
  apply,
  reset,
  clearSearch,
  direction,
  reviews,
  reload,
  change,
} = useArticleBrowser(toRef(props, 'status'))
const { enabled, selectionId, message, running, pending, selected, choose, toggle } = selection
const toolsOpen = ref(false)
const frame = ref<HTMLElement>()
const { width } = useElementSize(frame)
const wide = computed(() => width.value >= 1130)
const jobs = computed(() => props.status.jobs ?? {})
const lastSync = computed(() => (props.status.lastSync ? new Date(props.status.lastSync).toLocaleString() : 'Never'))
const filterCount = computed(() => Object.keys(advanced.value).length)
const items = computed(() => page.value?.articles ?? [])
const rail = computed(() => prefs.sort === 'title' && total.value > 0)
const gridStyle = computed(() => ({
  gridTemplateColumns: `repeat(auto-fill,minmax(min(${prefs.size}px,calc((100% - ${prefs.gap}px) / 2)),1fr))`,
  gap: prefs.gap + 'px',
}))
function toggleTools() {
  toolsOpen.value = !toolsOpen.value
}
function sync() {
  emit('sync')
}
function toggleJobs() {
  emit('toggleJobs')
}
function retryJobs() {
  emit('retryJobs')
}
function updated() {
  emit('refresh')
  void reload()
}
async function quickChange(item: LibraryArticle, action: 'archive' | 'favorite' | 'retry') {
  await change(item, action)
  if (action === 'retry') emit('refresh')
}
</script>
<template>
  <section ref="frame" class="flex h-full min-h-0 w-full min-w-0 flex-col">
    <BrowseHeader :inert="running" title="Articles" eyebrow="Browse" fallback-icon="Newspaper">
      <template #facts
        ><span class="hidden text-[13px] text-muted-foreground sm:inline">{{ page?.counts.all.toLocaleString() ?? 0 }} articles</span></template
      >
      <template #actions>
        <button :class="outlineButton" :disabled="busy || status.running" aria-label="Sync now" @click="sync">
          <AppIcon icon="RefreshCw" :class="status.running ? 'animate-spin' : ''" :size="15" /><span class="hidden sm:inline">{{
            status.running ? 'Syncing' : 'Sync now'
          }}</span>
        </button>
        <button :class="outlineButton" aria-label="Article preparation and author tools" :aria-expanded="toolsOpen" @click="toggleTools">
          <AppIcon icon="Ellipsis" />
        </button>
      </template>
      <template #below>
        <div
          class="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border bg-card/80 px-3 py-1.5 text-xs text-muted-foreground sm:text-[13px]"
        >
          <span class="font-semibold text-foreground">Wallabag</span>
          <span v-if="status.running" role="status">Syncing {{ status.processed }} of {{ status.total }}</span>
          <span v-else :title="status.url">Last sync {{ lastSync }} <span class="hidden sm:inline">· Every 15 min</span></span>
          <span v-if="status.error" class="text-destructive" role="alert">{{ status.error }}</span>
          <button
            v-if="status.paused || jobs.queued || jobs.running || jobs.failed"
            class="hover:underline"
            :class="jobs.failed ? 'text-destructive' : 'text-foreground'"
            @click="toggleTools"
          >
            {{ status.paused ? 'Preparation paused' : (jobs.queued ?? 0) + (jobs.running ?? 0) + ' preparing'
            }}{{ jobs.failed ? ' · ' + jobs.failed + ' failed' : '' }}
          </button>
          <div class="ml-auto flex items-center gap-3">
            <button
              v-if="jobs.review || reviewing"
              class="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 py-1 font-medium text-primary"
              @click="reviews"
            >
              <AppIcon icon="TriangleAlert" :size="13" />{{ reviewing ? 'Back to results' : jobs.review + ' need review' }}
            </button>
            <RouterLink :to="{ name: 'settings-wallabag' }" class="text-primary hover:underline">Settings</RouterLink>
          </div>
        </div>
      </template>
      <template #bar>
        <BrowseSearchField
          v-model="q"
          :placeholder="reviewing ? 'Search reviews' : 'Search title, author, site, tags'"
          :active="!!q"
          @clear="clearSearch"
        />
        <span :class="barDivider" class="max-sm:hidden" />
        <BrowseSortControl :label="sortLabel" :direction="prefs.direction" phone-sheet popover-class="w-56 p-2" @toggle-direction="direction">
          <label v-for="sort in articleSorts" :key="sort" class="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-muted"
            ><input v-model="prefs.sort" type="radio" name="article-sort" :value="sort" class="accent-primary" />{{ sortLabels[sort] }}</label
          >
        </BrowseSortControl>
        <button
          v-if="!reviewing"
          :class="[barButton, filterCount || filtersOpen ? 'bg-primary/10 text-primary' : '']"
          :aria-expanded="filtersOpen"
          aria-label="Filters"
          @click="toggleFilters"
        >
          <AppIcon icon="Funnel" :size="15" /><span class="max-sm:hidden">Filters</span><span v-if="filterCount">{{ filterCount }}</span>
        </button>
        <template v-if="wide && !reviewing">
          <span :class="barDivider" />
          <button v-for="option in articleStates" :key="option" :class="facetChip" :aria-pressed="state === option" @click="setState(option)">
            {{ stateLabels[option] }} <span class="opacity-75">{{ page?.counts[option]?.toLocaleString() ?? 0 }}</span>
          </button>
          <button
            :class="[barIconButton, prefs.filters.favoritesOnly ? 'bg-primary/15 text-primary' : '']"
            aria-label="Favorites"
            title="Favorites"
            :aria-pressed="!!prefs.filters.favoritesOnly"
            @click="toggleFavorites"
          >
            <AppIcon icon="Star" />
          </button>
        </template>
        <span :class="barDivider" class="max-sm:hidden" />
        <BrowseViewControls v-model:view-mode="prefs.view" :selection-mode="enabled" @toggle-selection="toggle">
          <template #display>
            <div class="grid gap-4 text-sm">
              <h3 class="font-semibold">Article display</h3>
              <label class="grid gap-1"
                >Titles<select v-model="prefs.title" class="rounded-lg border bg-background p-2">
                  <option value="overlay">On the cover</option>
                  <option value="below">Below the cover</option>
                  <option value="cover">On interaction</option>
                </select></label
              >
              <label class="grid gap-2"
                >Cover size · {{ prefs.size }} px<input v-model.number="prefs.size" type="range" min="110" max="260" step="5" class="accent-primary"
              /></label>
              <label class="grid gap-2"
                >Spacing · {{ prefs.gap }} px<input v-model.number="prefs.gap" type="range" min="6" max="40" step="2" class="accent-primary"
              /></label>
              <label class="flex items-center gap-2"><input v-model="prefs.badges" type="checkbox" class="accent-primary" />Show badges</label>
            </div>
          </template>
        </BrowseViewControls>
      </template>
    </BrowseHeader>
    <div
      v-if="!wide && !reviewing"
      :inert="running"
      class="mb-3 flex shrink-0 flex-wrap items-center gap-1 sm:gap-1.5 max-sm:[&>button]:px-2 max-sm:[&>button]:text-xs"
    >
      <button
        :class="[barIconButton, prefs.filters.favoritesOnly ? 'bg-primary/15 text-primary' : '']"
        aria-label="Favorites"
        :aria-pressed="!!prefs.filters.favoritesOnly"
        @click="toggleFavorites"
      >
        <AppIcon icon="Star" />
      </button>
      <button v-for="option in articleStates" :key="option" :class="facetChip" :aria-pressed="state === option" @click="setState(option)">
        {{ stateLabels[option] }} <span class="hidden sm:inline">{{ page?.counts[option]?.toLocaleString() ?? 0 }}</span>
      </button>
    </div>
    <div v-if="toolsOpen" class="mb-3 max-h-[45dvh] shrink-0 space-y-3 overflow-auto rounded-lg border bg-card p-3 text-sm">
      <div class="flex flex-wrap items-center gap-2">
        <strong>EPUB preparation</strong
        ><span class="mr-auto text-muted-foreground"
          >{{ jobs.ready || 0 }} ready · {{ jobs.queued || 0 }} queued · {{ jobs.running || 0 }} running · {{ jobs.failed || 0 }} failed</span
        >
        <button :class="outlineButton" :disabled="busy" @click="toggleJobs">{{ status.paused ? 'Resume queue' : 'Pause queue' }}</button>
        <button v-if="jobs.failed" :disabled="busy" :class="outlineButton" @click="retryJobs">Retry failed</button>
        <button :class="barIconButton" aria-label="Close tools" @click="toggleTools"><AppIcon icon="X" /></button>
      </div>
      <ArticleDetection @changed="updated" />
    </div>
    <ArticleFilters v-if="filtersOpen" :inert="running" :filters="prefs.filters" @apply="apply" @close="toggleFilters" />
    <ArticleSelectionBar v-if="enabled" :selection="selection" :items="items" :total="total" />
    <p v-if="message" role="status" class="mb-2 text-sm text-muted-foreground">{{ message }}</p>
    <div v-if="error" role="alert" class="mb-3 text-sm text-destructive">
      {{ error }} <button class="underline" @click="reload">Retry</button> <button class="underline" @click="reset">Clear filters</button>
    </div>
    <div class="relative flex min-h-0 grow">
      <main ref="viewport" class="min-w-0 grow overflow-auto pb-4" :aria-busy="loading || running">
        <div v-if="!items.length && !error" class="mx-auto max-w-md space-y-3 py-16 text-center">
          <AppIcon icon="Newspaper" :size="32" class="mx-auto text-muted-foreground" />
          <h2 class="font-medium">{{ loading ? 'Loading articles…' : 'No matching articles' }}</h2>
          <button v-if="!loading" :class="outlineButton" @click="reset">Clear filters</button>
        </div>
        <template v-else>
          <table v-if="prefs.view === 'table'" class="w-full min-w-[850px] table-fixed text-left text-[13px] [&_td]:pr-3 [&_td]:wrap-anywhere">
            <thead class="sticky top-0 z-20 bg-card text-xs text-muted-foreground">
              <tr class="[&_th]:py-3">
                <th class="w-[30%]">Article</th>
                <th>Source</th>
                <th>Added</th>
                <th>Published</th>
                <th class="w-[10%]">Reading time</th>
                <th>Progress</th>
                <th class="w-36 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              <ArticleResult
                v-for="item in items"
                :key="item.bookId"
                :item="item"
                :display="prefs"
                :selecting="enabled"
                :selected="selected(item)"
                :frozen="!!selectionId || running || !!pending"
                @select="choose"
                @change="quickChange"
              />
            </tbody>
          </table>
          <ul v-else class="p-0.5" :class="prefs.view === 'grid' ? 'grid' : 'divide-y'" :style="prefs.view === 'grid' ? gridStyle : undefined">
            <ArticleResult
              v-for="item in items"
              :key="item.bookId"
              :item="item"
              :display="prefs"
              :selecting="enabled"
              :selected="selected(item)"
              :frozen="!!selectionId || running || !!pending"
              @select="choose"
              @change="quickChange"
            />
          </ul>
        </template>
      </main>
      <nav
        v-if="rail"
        aria-label="Jump to title"
        class="ml-2 flex max-h-full shrink-0 flex-col self-center overflow-y-auto rounded-full border bg-background p-1"
      >
        <button
          v-for="entry in letters"
          :key="entry.label"
          class="size-5 shrink-0 rounded-full text-[11px] font-medium hover:bg-primary hover:text-primary-foreground disabled:opacity-35"
          :disabled="!entry.count"
          :class="offset >= entry.start && offset < entry.start + entry.count ? 'bg-primary text-primary-foreground' : ''"
          @click="go(entry.start)"
        >
          {{ entry.label }}
        </button>
      </nav>
    </div>
    <footer v-if="total > size" class="flex shrink-0 items-center justify-center gap-4 border-t py-2 text-xs text-muted-foreground">
      <button :disabled="!offset || loading" :class="outlineButton" @click="previous">Previous</button>
      <span>{{ (offset + 1).toLocaleString() }} to {{ (offset + items.length).toLocaleString() }} of {{ total.toLocaleString() }}</span>
      <button :disabled="offset + items.length >= total || loading" :class="outlineButton" @click="next">Next</button>
    </footer>
  </section>
</template>
