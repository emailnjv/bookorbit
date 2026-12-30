<script setup lang="ts">
import { FilePlus2, Plug, Newspaper } from '@lucide/vue'
import ReportImport from './ReportImport.vue'
import ReportConnectors from './ReportConnectors.vue'
import { useReportLibrary } from './composables/useReportLibrary'
import { field, button, primary } from './composables/reports'
defineProps<{ wallabag: boolean }>()
const { panel, page, seriesKey, importLink, query, search, next, previous, before, busy, error, alert } = useReportLibrary()
</script>
<template>
  <div class="h-full min-h-0 overflow-y-auto">
    <ReportImport v-if="panel === 'import'" />
    <ReportConnectors v-else-if="panel === 'connectors'" />
    <section v-else class="mx-auto grid max-w-6xl gap-5 p-4 sm:p-6">
      <header class="flex flex-wrap items-center gap-2">
        <div v-if="seriesKey" class="mr-auto grid min-w-0 gap-1">
          <RouterLink class="text-sm text-primary" to="/articles">All articles</RouterLink>
          <h1 class="break-words text-2xl font-semibold">{{ page?.items[0]?.series ?? seriesKey }}</h1>
        </div>
        <h1 v-else class="mr-auto text-2xl font-semibold">Articles</h1>
        <RouterLink v-if="wallabag" to="/articles?view=wallabag" :class="button">Wallabag library</RouterLink>
        <RouterLink to="/articles?connectors=1" :class="button"><Plug class="size-4" />Series and connectors</RouterLink>
        <RouterLink :to="importLink" :class="primary"><FilePlus2 class="size-4" />{{ seriesKey ? 'Import issue' : 'Import' }}</RouterLink>
      </header>
      <form class="flex flex-wrap items-center gap-2" @submit.prevent="search">
        <input
          v-model.trim="query.search"
          type="search"
          :class="field"
          class="flex-1 basis-52"
          aria-label="Search articles"
          placeholder="Search articles or series"
        />
        <select v-if="wallabag && !seriesKey" v-model="query.origin" :class="field" aria-label="Source" @change="search">
          <option value="all">All sources</option>
          <option value="native">BookOrbit</option>
          <option value="wallabag">Wallabag</option>
        </select>
        <select v-model="query.filter" :class="field" aria-label="Reading state" @change="search">
          <option value="all">All states</option>
          <option value="unread">Unread</option>
          <option value="favorite">Favorites</option>
          <option value="archived">Archived</option>
        </select>
        <button :class="button" :disabled="busy">Search</button>
      </form>
      <p v-if="error" ref="alert" tabindex="-1" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <p v-if="busy" role="status">Loading articles…</p>
      <div v-if="page?.items.length" class="divide-y rounded-xl border bg-card">
        <RouterLink
          v-for="row in page.items"
          :key="row.bookId"
          :to="row.issueId ? '/articles/issues/' + row.issueId : '/articles/' + row.bookId"
          class="flex flex-wrap items-center justify-between gap-3 p-4 hover:bg-muted/60 focus-visible:outline-primary"
        >
          <div class="grid min-w-0 flex-1 basis-64 gap-1">
            <span class="text-xs text-muted-foreground"
              >{{ row.issueId ? 'BookOrbit · ' + row.source : 'Wallabag' }} {{ row.series ? ' · ' + row.series : '' }}
              {{ row.issueDate ? ' · ' + row.issueDate : '' }}</span
            >
            <h2 class="break-words font-semibold">{{ row.title }}</h2>
            <span v-if="row.issueId" class="text-xs text-muted-foreground">Edition {{ row.edition }} of {{ row.editions }}</span>
          </div>
          <span class="rounded-md bg-muted px-2 py-1 text-xs"
            >{{ row.favorite ? '★ ' : ''
            }}{{ row.status !== 'ready' ? row.status : row.archived ? 'Archived' : row.progress ? Math.round(row.progress) + '%' : 'Unread' }}</span
          >
        </RouterLink>
      </div>
      <div v-else-if="page && !busy" class="grid justify-items-center gap-3 rounded-xl border border-dashed p-12 text-center">
        <Newspaper class="size-8 text-muted-foreground" />
        <p>No articles here yet.</p>
        <RouterLink class="text-sm text-primary" :to="importLink">Import a report</RouterLink>
      </div>
      <nav v-if="before.length || page?.nextBefore" class="flex justify-between" aria-label="Article pages">
        <button :class="button" :disabled="busy || !before.length" @click="previous">Previous</button
        ><button :class="button" :disabled="busy || !page?.nextBefore" @click="next">Next</button>
      </nav>
    </section>
  </div>
</template>
