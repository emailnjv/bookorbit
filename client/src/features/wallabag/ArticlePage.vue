<script setup lang="ts">
import { defineAsyncComponent } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import ArticleCover from './ArticleCover.vue'
import ArticleDetails from './ArticleDetails.vue'
import ArticleReview from './ArticleReview.vue'
import ArticleDetection from './ArticleDetection.vue'
import { stateLabels } from './composables/useArticleBrowser'
import { useArticlePage } from './composables/useArticlePage'
import { readable, readingLabel } from './composables/useArticleDownloads'
const AddToCollectionSheet = defineAsyncComponent(() => import('@/features/collection/components/AddToCollectionSheet.vue'))
const {
  item,
  allowed,
  busy,
  error,
  canDownload,
  source,
  authors,
  annotations,
  notesError,
  more,
  dialog,
  collectionOpen,
  tags,
  message,
  downloading,
  next,
  previous,
  close,
  metadata,
  review,
  editTags,
  collections,
  download,
  reload,
  saveTags,
  archive,
  favorite,
  retry,
} = useArticlePage()
const button = 'inline-flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50'
const primary = 'inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90'
</script>
<template>
  <section class="mx-auto w-full max-w-6xl space-y-6 py-4">
    <RouterLink :to="{ name: 'articles' }" class="inline-flex items-center gap-1 text-sm text-primary hover:underline"
      ><AppIcon icon="ArrowLeft" /> Articles</RouterLink
    >
    <p v-if="!allowed" role="alert">You need Wallabag sync permission to use Articles.</p>
    <p v-if="error" role="alert" class="text-destructive">{{ error }} <button class="underline" @click="reload">Retry</button></p>
    <p v-if="busy && !item" role="status">Loading article…</p>
    <template v-if="item && allowed">
      <div class="grid gap-7 sm:grid-cols-[minmax(160px,22%)_minmax(0,1fr)]">
        <div class="mx-auto w-40 sm:w-full"><ArticleCover :item="item" /></div>
        <div class="min-w-0 space-y-4">
          <div class="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span class="rounded-full bg-primary/10 px-2.5 py-1 font-medium text-primary">{{ stateLabels[item.readingState] }}</span>
            <span v-if="item.favorite" class="inline-flex items-center gap-1 text-primary"><AppIcon icon="Star" />Favorite</span>
            <span v-if="item.readingMinutes">{{ item.readingMinutes }} min read</span>
            <span v-if="item.language">{{ item.language }}</span>
          </div>
          <h1 class="text-2xl font-bold tracking-tight text-pretty wrap-anywhere sm:text-4xl">{{ item.title }}</h1>
          <p v-if="authors" class="font-medium">{{ authors }}</p>
          <div class="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span v-if="item.publisher">{{ item.publisher }}</span>
            <a
              v-if="source"
              :href="source"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 break-all text-primary hover:underline"
              >{{ item.source?.site || 'Original article' }} <AppIcon icon="ExternalLink" :size="13"
            /></a>
            <span v-if="item.publishedDate">Published {{ item.publishedDate }}</span
            ><span>Added {{ new Date(item.addedAt).toLocaleDateString() }}</span>
          </div>
          <div class="flex items-center gap-3 text-xs text-muted-foreground">
            <progress class="h-1.5 w-48 max-w-[45%] accent-primary" :value="item.progress" max="100" aria-label="Reading progress" />{{
              Math.round(item.progress)
            }}% <span v-if="item.lastReadAt">Last read {{ new Date(item.lastReadAt).toLocaleDateString() }}</span>
          </div>
          <fieldset :disabled="busy" class="flex flex-wrap gap-2">
            <RouterLink v-if="readable(item)" :to="{ name: 'reader', params: { bookId: item.bookId, fileId: item.fileId } }" :class="primary"
              ><AppIcon icon="BookOpen" />{{ readingLabel(item) }}</RouterLink
            >
            <button :class="button" @click="archive">{{ item.archived ? 'Unarchive' : 'Archive' }}</button>
            <button :class="button" :aria-pressed="item.favorite" @click="favorite">{{ item.favorite ? 'Remove favorite' : 'Favorite' }}</button>
            <button :class="button" @click="metadata">Edit metadata</button>
            <button v-if="canDownload" :class="button" :disabled="!readable(item) || downloading" @click="download">
              <AppIcon icon="Download" />Download EPUB
            </button>
          </fieldset>
          <p v-if="message" role="status" class="text-sm">{{ message }}</p>
          <div class="flex flex-wrap items-center gap-2 text-sm">
            <span v-for="tag in item.tags" :key="tag" class="rounded-md bg-muted px-2 py-1">#{{ tag }}</span
            ><button class="text-primary" @click="editTags">Edit tags</button>
          </div>
          <form v-if="dialog === 'tags'" class="flex flex-wrap gap-2" @submit.prevent="saveTags">
            <input
              v-model="tags"
              class="min-w-0 grow rounded-lg border bg-card px-3"
              aria-label="Comma-separated tags"
              placeholder="Separate tags with commas"
            /><button :class="primary" :disabled="busy">Save tags</button><button type="button" :class="button" @click="close">Cancel</button>
          </form>
          <div class="flex flex-wrap items-center gap-2 text-sm">
            <RouterLink
              v-for="c in item.collections"
              :key="c.id"
              :to="{ name: 'collection', params: { id: c.id } }"
              class="rounded-md border px-2 py-1"
              >{{ c.name }}</RouterLink><button class="text-primary" @click="collections">Collections</button>
          </div>
          <p v-if="item.description" class="text-sm leading-relaxed whitespace-pre-line">{{ item.description }}</p>
          <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>EPUB · {{ item.job }}</span>
            <button v-if="item.job === 'review'" :class="button" @click="review">Review replacement</button>
            <button v-if="item.job === 'queued' || item.job === 'running'" class="text-primary" @click="reload">Check progress</button>
            <button v-else :class="button" :disabled="busy" @click="retry">{{ item.job === 'ready' ? 'Refresh metadata' : 'Retry' }}</button>
          </div>
          <ArticleDetection
            v-if="!item.authors?.length && !item.source?.authors?.length && !item.lockedFields?.includes('authors')"
            :book-id="item.bookId"
            @changed="reload"
          />
        </div>
      </div>
      <section class="space-y-3 border-t pt-5">
        <h2 class="text-lg font-semibold">
          Highlights <span class="text-muted-foreground">{{ annotations?.total }}</span>
        </h2>
        <p v-if="notesError" role="alert">{{ notesError }}</p>
        <p v-else-if="annotations?.total === 0" class="text-sm text-muted-foreground">No highlights yet.</p>
        <article v-for="note in annotations?.items" :key="note.id" class="space-y-2 rounded-xl border bg-card p-4">
          <blockquote class="border-l-2 border-primary pl-3 text-sm whitespace-pre-line">{{ note.text }}</blockquote>
          <p v-if="note.note" class="text-sm text-muted-foreground">{{ note.note }}</p>
        </article>
        <div v-if="annotations && (more || annotations.page > 1)" class="flex justify-between">
          <button :class="button" :disabled="annotations.page === 1" @click="previous">Previous</button
          ><button :class="button" :disabled="!more" @click="next">Next</button>
        </div>
      </section>
      <ArticleDetails v-if="dialog === 'metadata'" :item="item" @changed="reload" @close="close" />
      <ArticleReview v-if="dialog === 'review'" :item="item" @changed="reload" @close="close" />
      <AddToCollectionSheet
        v-if="collectionOpen"
        v-model:open="collectionOpen"
        :selection-payload="{ bookIds: [item.bookId] }"
        :selected-count="1"
        @done="reload"
      />
    </template>
  </section>
</template>
