<script setup lang="ts">
import { useArticles } from './composables/useArticles'
defineProps<{ settings?: boolean }>()
const {
  allowed,
  login,
  error,
  busy,
  data,
  status,
  articles,
  lastSync,
  editing,
  tags,
  search,
  tag,
  filter,
  cursors,
  connect,
  sync,
  find,
  next,
  back,
  editTags,
  saveTags,
  archive,
  favorite,
} = useArticles()
const field = 'min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm'
const button = 'rounded-lg border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50'
const primary = 'rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50'
</script>
<template>
  <section class="mx-auto w-full max-w-5xl space-y-5 p-4 sm:p-6">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-2xl font-semibold">{{ settings ? 'Wallabag' : 'Articles' }}</h1>
      <RouterLink v-if="allowed && status" class="text-sm text-primary hover:underline" :to="{ name: settings ? 'articles' : 'settings-wallabag' }">{{
        settings ? 'Open articles' : 'Wallabag settings'
      }}</RouterLink>
    </header>
    <p v-if="!allowed" role="alert">You need Wallabag sync permission to use Articles.</p>
    <template v-else>
      <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
      <div v-if="status" class="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
        <div class="min-w-0 space-y-1 text-sm" aria-live="polite">
          <p class="break-all font-medium">{{ status.url }}</p>
          <p class="text-muted-foreground">Last sync {{ lastSync }} · Every 15 minutes</p>
          <p v-if="status.running">Syncing {{ status.processed }} of {{ status.total }} · {{ status.failed }} failed</p>
          <p v-if="status.error" class="text-destructive">{{ status.error }} ({{ status.failed }} failed)</p>
        </div>
        <button :class="primary" :disabled="busy || status.running" @click="sync">Sync now</button>
      </div>
      <form v-if="data && (settings || !status)" class="grid max-w-xl gap-4" @submit.prevent="connect">
        <h2 class="text-lg font-semibold">{{ status ? 'Reconnect your account' : 'Connect Wallabag' }}</h2>
        <p class="text-sm text-muted-foreground">
          Use the API client credentials from your Wallabag account. All saved articles will be converted to EPUB. Unread articles will sync to Kobo.
        </p>
        <label class="grid gap-1"
          >Wallabag URL<input v-model.trim="login.url" :class="field" type="url" placeholder="https://wallabag.example.org" required
        /></label>
        <label class="grid gap-1">Client ID<input v-model.trim="login.clientId" :class="field" required /></label>
        <label class="grid gap-1"
          >Client secret<input v-model="login.clientSecret" :class="field" type="password" autocomplete="off" required
        /></label>
        <label class="grid gap-1">Username<input v-model.trim="login.username" :class="field" autocomplete="username" required /></label>
        <label class="grid gap-1"
          >Password<input v-model="login.password" :class="field" type="password" autocomplete="current-password" required
        /></label>
        <button :class="primary" :disabled="busy || status?.running">Connect and sync</button>
      </form>
      <template v-else-if="status && !settings">
        <form class="grid grid-cols-2 gap-2 sm:flex" @submit.prevent="find">
          <input
            v-model="search"
            type="search"
            aria-label="Search article titles"
            placeholder="Search titles"
            :class="field"
            class="col-span-2 grow"
          />
          <input v-model="tag" aria-label="Filter by tag" placeholder="Tag" :class="field" />
          <select v-model="filter" aria-label="Article filter" :class="field" @change="find">
            <option value="unread">Unread</option>
            <option value="archived">Archived</option>
            <option value="favorites">Favorites</option>
            <option value="all">All articles</option>
          </select>
          <button :disabled="busy" :class="button">Search</button>
        </form>
        <p v-if="!articles.length && !busy" class="py-8 text-center text-muted-foreground">
          {{ status.running ? 'Preparing articles…' : 'No articles match these filters.' }}
        </p>
        <ul class="divide-y">
          <li v-for="item in articles" :key="item.bookId" class="space-y-3 py-4">
            <RouterLink
              :to="{ name: 'reader', params: { bookId: item.bookId, fileId: item.fileId } }"
              class="block text-lg font-medium break-words hover:text-primary"
              >{{ item.title }}</RouterLink
            >
            <p class="text-sm break-words text-muted-foreground">
              {{ item.archived ? 'Archived' : 'Unread' }} <span v-for="label in item.tags" :key="label" class="ml-2">#{{ label }}</span>
            </p>
            <div class="flex flex-wrap gap-2">
              <button :disabled="busy" :class="button" @click="archive(item)">{{ item.archived ? 'Mark unread' : 'Archive' }}</button>
              <button :disabled="busy" :class="button" :aria-pressed="item.favorite" @click="favorite(item)">
                {{ item.favorite ? 'Remove favorite' : 'Favorite' }}
              </button>
              <button :class="button" @click="editTags(item)">Edit tags</button>
            </div>
            <form v-if="editing === item.bookId" class="flex gap-2" @submit.prevent="saveTags(item)">
              <input v-model="tags" aria-label="Comma-separated tags" placeholder="Comma-separated tags" class="grow" :class="field" />
              <button :disabled="busy" :class="primary">Save tags</button>
            </form>
          </li>
        </ul>
        <div class="flex justify-between">
          <button :class="button" :disabled="!cursors.length || busy" @click="back">Previous</button
          ><button :class="button" :disabled="!data?.hasMore || busy" @click="next">Next</button>
        </div>
      </template>
    </template>
  </section>
</template>
