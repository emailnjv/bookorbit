<script setup lang="ts">
import { SECRET_INPUT_ATTRS } from '@/lib/secret-input'
import { defineAsyncComponent } from 'vue'
import ArticleCover from './ArticleCover.vue'
import ArticleDetails from './ArticleDetails.vue'
import ArticleReview from './ArticleReview.vue'
import ArticleDetection from './ArticleDetection.vue'
import { useArticleDownloads, readable } from './composables/useArticleDownloads'
import { useArticles } from './composables/useArticles'
const AddToCollectionSheet = defineAsyncComponent(() => import('@/features/collection/components/AddToCollectionSheet.vue'))
defineProps<{ settings?: boolean }>()
const {
  job,
  grid,
  toggleGrid,
  selected,
  selectedArticles,
  collectionOpen,
  collectionIds,
  itemCollections,
  selectedCollections,
  detail,
  review,
  showDetails,
  closeDetails,
  showReview,
  closeReview,
  reload,
  changed,
  toggleJobs,
  retryJobs,
  retry,
  canDownload,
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
const { message, downloading, downloadOne, exportSelected, stopDownloads, available } = useArticleDownloads(canDownload, selectedArticles)
const field = 'min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm'
const button = 'rounded-lg border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50'
const primary = 'rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50'
</script>
<template>
  <section class="mx-auto w-full max-w-7xl space-y-5 p-4 sm:p-6">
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
          >Client secret<input v-model="login.clientSecret" :class="field" type="text" class="input-secret" v-bind="SECRET_INPUT_ATTRS" required
        /></label>
        <label class="grid gap-1">Username<input v-model.trim="login.username" :class="field" autocomplete="username" required /></label>
        <label class="grid gap-1"
          >Password<input v-model="login.password" :class="field" type="text" class="input-secret" v-bind="SECRET_INPUT_ATTRS" required
        /></label>
        <button :class="primary" :disabled="busy || status?.running">Connect and sync</button>
      </form>
      <template v-else-if="status && !settings">
        <section v-if="status.jobs" class="space-y-3 rounded-xl border bg-card p-4 text-sm">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2 class="font-semibold">Article preparation <span v-if="status.paused" class="text-muted-foreground">· Paused</span></h2>
            <div class="flex flex-wrap gap-2">
              <button :class="button" :disabled="busy" @click="toggleJobs">{{ status.paused ? 'Resume queue' : 'Pause queue' }}</button>
              <button v-if="!cursors.length && status.jobs.failed" :class="button" :disabled="busy" @click="retryJobs">Retry failed</button>
            </div>
          </div>
          <p v-if="!cursors.length" class="text-muted-foreground" role="status">
            {{ status.jobs.queued || 0 }} queued · {{ status.jobs.running || 0 }} running · {{ status.jobs.review || 0 }} waiting for review ·
            {{ status.jobs.failed || 0 }} failed · {{ status.jobs.ready || 0 }} ready · {{ status.jobs.cancelled || 0 }} cancelled
          </p>
        </section>
        <ArticleDetection @changed="reload" />
        <form class="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap" @submit.prevent="find">
          <input
            v-model="search"
            maxlength="200"
            type="search"
            aria-label="Search article titles"
            placeholder="Search titles"
            :class="field"
            class="col-span-2 grow"
          />
          <input v-model="tag" maxlength="100" aria-label="Filter by tag" placeholder="Tag" :class="field" />
          <select v-model="filter" :disabled="busy" aria-label="Article filter" :class="field" @change="find">
            <option value="unread">Unread</option>
            <option value="archived">Archived</option>
            <option value="favorites">Favorites</option>
            <option value="all">All articles</option>
          </select>
          <select v-model="job" aria-label="Preparation status" :disabled="busy" :class="field" @change="find">
            <option value="">All stages</option>
            <option value="queued">Queued</option>
            <option value="running">Running</option>
            <option value="ready">Ready</option>
            <option value="review">Waiting for review</option>
            <option value="failed">Failed</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <button :disabled="busy" :class="button">Search</button>
        </form>
        <p v-if="!articles.length && !busy" class="py-8 text-center text-muted-foreground">
          {{ status.running ? 'Preparing articles…' : 'No articles match these filters.' }}
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <button :class="button" @click="toggleGrid">{{ grid ? 'List view' : 'Cover view' }}</button>
          <template v-if="selected.length">
            <span class="text-sm">{{ selected.length }} selected on this page</span>
            <button :class="button" @click="selectedCollections">Manage collections</button>
            <button v-if="canDownload" :class="button" :disabled="downloading || !available.length" @click="exportSelected">
              Export {{ available.length }} ready EPUBs
            </button>
          </template>
          <span v-if="message" role="status" class="text-sm text-muted-foreground">{{ message }}</span>
          <button v-if="downloading" :class="button" @click="stopDownloads">Stop export</button>
        </div>
        <ul :class="grid ? 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4' : 'divide-y'">
          <li
            v-for="item in articles"
            :key="item.bookId"
            :class="grid ? 'min-w-0 space-y-3 rounded-xl border bg-card p-3' : 'flex min-w-0 gap-3 py-4'"
          >
            <ArticleCover :item="item" :class="grid ? 'mx-auto w-full max-w-48' : 'w-16 self-start sm:w-24'" />
            <div class="min-w-0 grow space-y-3">
              <div class="flex items-start gap-2">
                <input v-model="selected" type="checkbox" :value="item.bookId" :aria-label="'Select ' + item.title" class="mt-1.5 shrink-0" />
                <RouterLink
                  v-if="readable(item)"
                  :to="{ name: 'reader', params: { bookId: item.bookId, fileId: item.fileId } }"
                  class="min-w-0 text-lg font-medium break-words hover:text-primary"
                  >{{ item.title }}</RouterLink
                >
                <h2 v-else class="min-w-0 text-lg font-medium break-words">{{ item.title }}</h2>
              </div>
              <div class="flex flex-wrap gap-x-2 text-sm break-words">
                <RouterLink
                  v-for="person in item.authors"
                  :key="person.id"
                  class="text-primary hover:underline"
                  :to="{ name: 'author-detail', params: { id: person.id } }"
                  >{{ person.name }}</RouterLink
                >
                <RouterLink v-if="item.publisher" class="text-primary hover:underline" :to="{ name: 'publisher', query: { name: item.publisher } }">{{
                  item.publisher
                }}</RouterLink>
                <span v-else-if="item.source?.site" class="text-muted-foreground">{{ item.source.site }}</span>
              </div>
              <p class="text-sm break-words text-muted-foreground">
                {{ item.archived ? 'Archived' : 'Unread' }}<span v-if="item.job"> · {{ item.job }}</span
                ><span v-for="label in item.tags" :key="label" class="ml-2">#{{ label }}</span>
              </p>
              <div v-if="item.collections?.length" class="flex flex-wrap gap-2">
                <RouterLink
                  v-for="collection in item.collections"
                  :key="collection.id"
                  :to="{ name: 'collection', params: { id: collection.id } }"
                  class="rounded-lg bg-muted px-2 py-1 text-xs hover:underline"
                  >{{ collection.name }}</RouterLink
                >
              </div>
              <div class="flex flex-wrap gap-2">
                <button :disabled="busy" :class="button" @click="archive(item)">{{ item.archived ? 'Mark unread' : 'Archive' }}</button>
                <button :disabled="busy" :class="button" :aria-pressed="item.favorite" @click="favorite(item)">
                  {{ item.favorite ? 'Remove favorite' : 'Favorite' }}
                </button>
                <button :class="button" @click="editTags(item)">Edit tags</button>
                <button :class="button" @click="showDetails(item)">Details</button>
                <button :class="button" @click="itemCollections(item)">Collections</button>
                <button v-if="canDownload" :disabled="!readable(item) || downloading" :class="button" @click="downloadOne(item)">
                  Download EPUB
                </button>
                <button v-if="item.job === 'review'" :class="primary" @click="showReview(item)">Review replacement</button>
                <button v-if="item.job && item.job !== 'running' && item.job !== 'queued'" :disabled="busy" :class="button" @click="retry(item)">
                  {{ item.job === 'ready' ? 'Refresh metadata' : 'Retry' }}
                </button>
              </div>
              <form v-if="editing === item.bookId" class="flex gap-2" @submit.prevent="saveTags(item)">
                <input v-model="tags" aria-label="Comma-separated tags" placeholder="Comma-separated tags" class="grow" :class="field" />
                <button :disabled="busy" :class="primary">Save tags</button>
              </form>
              <p v-if="item.source?.authors?.length && !item.authors?.length" class="text-sm text-muted-foreground">
                Byline · {{ item.source.authors.join(', ') }}. Check this credit in Details.
              </p>
              <ArticleDetection
                v-if="!item.authors?.length && !item.source?.authors?.length && !item.lockedFields?.includes('authors')"
                :book-id="item.bookId"
                @changed="reload"
              />
            </div>
          </li>
        </ul>
        <ArticleDetails v-if="detail" :item="detail" @close="closeDetails" @changed="changed" />
        <ArticleReview v-if="review" :item="review" @close="closeReview" @changed="changed" />
        <AddToCollectionSheet
          v-if="collectionIds.length"
          v-model:open="collectionOpen"
          :selection-payload="{ bookIds: collectionIds }"
          :selected-count="collectionIds.length"
          @done="reload"
        />
        <div class="flex justify-between">
          <button :class="button" :disabled="!cursors.length || busy" @click="back">Previous</button
          ><button :class="button" :disabled="!data?.hasMore || busy" @click="next">Next</button>
        </div>
      </template>
    </template>
  </section>
</template>
