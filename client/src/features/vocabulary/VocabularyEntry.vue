<script setup lang="ts">
import type { VocabularyEntry, VocabularyOverview } from '@bookorbit/types'
import { useVocabularyEntry } from './composables/useVocabularyEntry'
import { dateLabel } from './vocabulary'
const props = defineProps<{ id: string; devices: VocabularyOverview['devices'] }>()
const emit = defineEmits<{ saved: [value: VocabularyEntry]; close: [] }>()
function close() {
  emit('close')
}
function lastSync(deviceId: string) {
  return dateLabel(props.devices.find((d) => d.deviceId === deviceId)?.lastSync)
}
const {
  entry,
  draft,
  tags,
  saving,
  loading,
  looking,
  error,
  senses,
  results,
  duplicates,
  choosing,
  search,
  submit,
  choose,
  findBooks,
  match,
  reject,
  findDuplicates,
  link,
  lookup,
  pick,
  edited,
} = useVocabularyEntry(props.id, (value) => emit('saved', value))
</script>
<template>
  <article class="min-w-0 space-y-4 rounded-xl border border-border bg-card p-4 text-sm">
    <div class="flex items-center justify-between gap-3">
      <h2 class="text-lg font-semibold">{{ entry ? 'Edit word' : 'New word' }}</h2>
      <button class="text-primary" @click="close">Back to collection</button>
    </div>
    <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
    <p v-if="loading">Loading word...</p>
    <form v-else-if="entry || id === 'new'" class="space-y-3" @submit.prevent="submit">
      <div class="grid gap-2 sm:grid-cols-[2fr_1fr]">
        <label
          >Word<input
            v-model.trim="draft.term"
            required
            maxlength="500"
            class="mt-1 w-full rounded-md border border-input bg-background p-2 text-base font-semibold"
        /></label>
        <label
          >Language code<input
            v-model.trim="draft.language"
            placeholder="Unknown"
            maxlength="40"
            class="mt-1 w-full rounded-md border border-input bg-background p-2"
        /></label>
      </div>
      <label class="block"
        >Definition<textarea
          v-model="draft.definition"
          rows="3"
          maxlength="5000"
          class="mt-1 w-full rounded-md border border-input bg-background p-2"
          @input="edited"
        />
      </label>
      <p v-if="draft.provider" class="break-all text-xs text-muted-foreground">{{ draft.provider }}</p>
      <button type="button" :disabled="looking || !draft.term" class="font-medium text-primary disabled:opacity-50" @click="lookup">
        {{ looking ? 'Looking up...' : 'Look up meaning' }}
      </button>
      <p class="text-xs text-muted-foreground">Lookup sends this word to Free Dictionary or Wiktionary.</p>
      <p v-if="senses === null">No definitions found.</p>
      <div v-if="senses" class="max-h-64 space-y-2 overflow-auto rounded-md bg-muted p-3">
        <p>{{ senses.provider }} {{ senses.phonetic }}</p>
        <audio v-if="senses.audioUrl?.startsWith('https://')" controls preload="none" :src="senses.audioUrl" class="max-w-full" />
        <div v-for="(sense, i) in senses.entries" :key="i">
          <p class="text-xs text-muted-foreground">{{ sense.partOfSpeech }}</p>
          <button
            v-for="(d, j) in sense.definitions"
            :key="j"
            type="button"
            class="block w-full py-1 text-left hover:underline"
            @click="pick(d.definition, sense.sourceWord)"
          >
            {{ d.definition }}
          </button>
        </div>
      </div>
      <label class="block"
        >Notes<textarea v-model="draft.notes" rows="2" maxlength="10000" class="mt-1 w-full rounded-md border border-input bg-background p-2" />
      </label>
      <label class="block"
        >Tags, separated by commas<input v-model="tags" class="mt-1 w-full rounded-md border border-input bg-background p-2"
      /></label>
      <div class="flex flex-wrap items-center gap-3">
        <label><input v-model="draft.favorite" type="checkbox" /> Favorite</label>
        <label><input v-model="draft.archived" type="checkbox" /> Archived</label>
        <button :disabled="saving" class="ml-auto rounded-md bg-primary px-4 py-2 text-primary-foreground">
          {{ saving ? 'Saving...' : 'Save word' }}
        </button>
      </div>
    </form>
    <template v-if="entry">
      <h3 class="border-t border-border pt-4 font-semibold">Sources</h3>
      <p class="text-xs text-muted-foreground">Added to BookOrbit {{ dateLabel(entry.firstSeenAt) }}</p>
      <section v-for="src in entry.sources" :key="src.id" class="space-y-2 break-words rounded-lg bg-muted/60 p-3">
        <div class="flex flex-wrap gap-2 font-medium">
          <span>{{ src.word }}</span><span>{{ src.sourceTitle || 'Unknown title' }}</span>
        </div>
        <blockquote v-if="src.before || src.after || src.selectedText" class="border-l-2 border-primary pl-3 leading-relaxed">
          {{ src.before }}<strong class="text-primary">{{ src.selectedText || src.word }}</strong
          >{{ src.after }}
        </blockquote>
        <p class="text-xs text-muted-foreground">
          {{ src.deviceId || 'BookOrbit' }} <span v-if="src.reportedAt"> · Saved {{ dateLabel(src.reportedAt) }}</span
          ><span v-if="src.deviceId"> · Last sync {{ lastSync(src.deviceId) }}</span>
        </p>
        <p v-if="!src.present">Missing on device</p>
        <p v-if="src.counter !== null">Device counter {{ src.counter }} · Observed {{ dateLabel(src.observedAt) }}</p>
        <RouterLink
          v-if="src.book"
          class="block text-primary underline"
          :to="{ name: src.book.article ? 'article-details' : 'book-detail', params: { bookId: src.book.bookId } }"
          >{{ src.book.title }} {{ src.book.author }}</RouterLink
        >
        <p v-if="src.bookId && src.sourceTitle !== src.matchedTitle">The source title changed. Check this match.</p>
        <p v-else-if="!src.bookId">{{ src.rejected ? 'Match rejected' : 'No confirmed book' }}</p>
        <button v-for="book in src.candidates" :key="book.bookId" class="block text-left text-primary" @click="match(src, book)">
          Confirm {{ book.title }} {{ book.author }}
        </button>
        <div class="flex flex-wrap gap-3 text-xs text-primary">
          <button @click="choose(src)">Find a book</button>
          <button v-if="src.bookId || src.candidates?.length" @click="reject(src)">{{ src.bookId ? 'Unlink' : 'Reject matches' }}</button>
          <button @click="findDuplicates(src)">Link to another entry</button>
        </div>
        <div v-if="choosing === src.id" class="space-y-2">
          <form class="flex gap-2" @submit.prevent="findBooks">
            <input
              v-model="search"
              aria-label="Book title"
              placeholder="Book or article title"
              class="min-w-0 flex-1 rounded-md bg-background p-2"
            /><button>Search</button>
          </form>
          <button v-for="book in results" :key="book.bookId" class="block text-left text-primary" @click="match(src, book)">
            Confirm {{ book.title }} {{ book.author }}
          </button>
          <button v-for="word in duplicates" :key="word.id" class="block text-left text-primary" @click="link(word)">
            {{ word.term }} · {{ word.language || 'Unknown' }} · {{ word.definition || word.sources[0]?.deviceId }}
          </button>
        </div>
      </section>
    </template>
  </article>
</template>
