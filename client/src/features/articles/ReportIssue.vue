<script setup lang="ts">
import { useIssue } from './composables/useReportLibrary'
import { button, primary } from './composables/reports'
const { current, editions, older, newer, cursor, restore, retry, toggle, remove, allowed, canDelete, load, id, busy, error, alert } = useIssue()
</script>
<template>
  <div class="h-full overflow-y-auto">
    <section class="mx-auto grid max-w-4xl gap-5 p-4 sm:p-6">
      <header class="flex flex-wrap items-center justify-between gap-2">
        <RouterLink class="text-sm text-primary" to="/articles">All articles</RouterLink>
        <RouterLink v-if="allowed && current" :class="button" :to="'/articles?correct=' + id">Add edition</RouterLink>
      </header>
      <p v-if="!allowed" role="alert">Native article access required.</p>
      <p v-if="error" ref="alert" tabindex="-1" role="alert" class="text-destructive">
        {{ error }} <button class="underline" @click="load">Refresh</button>
      </p>
      <template v-if="current">
        <div class="grid gap-2">
          <p class="text-sm text-muted-foreground">{{ current.series ?? current.source }} {{ current.issueDate }}</p>
          <h1 class="break-words text-2xl font-semibold">{{ current.title }}</h1>
          <RouterLink
            v-if="current.fileId && current.status === 'ready'"
            class="justify-self-start"
            :class="primary"
            :to="{ name: 'reader', params: { bookId: current.bookId, fileId: current.fileId } }"
            >Read edition {{ current.edition }}</RouterLink
          >
        </div>
        <h2 class="font-medium">Edition history · {{ current.editions }}</h2>
        <article v-for="row in editions" :key="row.bookId" class="grid gap-3 rounded-xl border bg-card p-4">
          <header class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="font-semibold">Edition {{ row.edition }} {{ row.current ? ' · Current' : '' }}</h3>
            <span class="text-xs text-muted-foreground">{{ new Date(row.submittedAt).toLocaleString() }}</span>
          </header>
          <p class="break-words text-sm">
            {{ row.title }} · {{ row.source }} ·
            {{ row.status === 'ready' ? (row.archived ? 'Archived' : row.progress ? Math.round(row.progress) + '% read' : 'Unread') : row.status }}
          </p>
          <a v-if="row.sourceUrl" :href="row.sourceUrl" target="_blank" rel="noreferrer" class="text-sm text-primary">Open source</a>
          <p v-for="warning in row.warnings" :key="warning" class="text-sm" role="status">{{ warning }}</p>
          <div class="flex flex-wrap gap-2">
            <RouterLink v-if="row.fileId" :class="button" :to="{ name: 'reader', params: { bookId: row.bookId, fileId: row.fileId } }"
              >Open</RouterLink
            >
            <button v-if="row.fileId && !row.current" :disabled="busy" :class="button" @click="restore(row)">Make current</button>
            <button v-if="row.status === 'failed'" :disabled="busy" :class="button" @click="retry(row)">Retry</button>
            <button :disabled="busy" :class="button" @click="toggle(row, 'favorite')">{{ row.favorite ? 'Unfavorite' : 'Favorite' }}</button>
            <button :disabled="busy" :class="button" @click="toggle(row, 'archived')">{{ row.archived ? 'Unarchive' : 'Archive' }}</button>
          </div>
        </article>
        <nav class="flex gap-2">
          <button v-if="cursor.length" :class="button" @click="newer">Newer editions</button
          ><button v-if="(editions.at(-1)?.edition ?? 1) > 1" :class="button" @click="older">Older editions</button>
        </nav>
        <button v-if="canDelete" class="justify-self-start text-sm text-destructive" :disabled="busy" @click="remove">
          Delete issue and all editions
        </button>
      </template>
    </section>
  </div>
</template>
