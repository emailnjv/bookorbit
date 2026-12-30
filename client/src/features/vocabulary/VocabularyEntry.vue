<script setup lang="ts">
import DictionaryNotice from './DictionaryNotice.vue'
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
  notices,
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
  meanings,
  primary,
  remove,
  move,
  addMeaning,
  pickAll,
  needsSetup,
  accept,
  dismiss,
  ignore,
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
      <div v-if="entry?.proposal" class="space-y-2 rounded-lg bg-muted p-3">
        <h3 class="font-semibold">Review suggestions</h3>
        <p v-if="entry.proposal.conflict">{{ entry.proposal.conflict }}</p>
        <p v-if="entry.proposal.language">Language · {{ entry.proposal.language }}</p>
        <p v-for="(m, i) in entry.proposal.meanings" :key="i" class="break-words">
          {{ m.primary ? 'Primary · ' : '' }}{{ m.text }}<small class="block text-muted-foreground">{{ m.provider }}</small>
        </p>
        <button
          class="mr-3 font-medium text-primary"
          type="button"
          :disabled="saving"
          v-if="entry.proposal.meanings || entry.proposal.language"
          @click="accept"
        >
          Accept suggestions</button
        ><button type="button" :disabled="saving" @click="dismiss">Dismiss</button>
      </div>
      <div class="flex items-center justify-between">
        <h3 class="font-semibold">Meanings</h3>
        <button type="button" class="text-primary" @click="addMeaning">Add meaning</button>
      </div>
      <div v-for="(m, i) in meanings" :key="i" class="space-y-1">
        <div class="flex flex-wrap items-center gap-3 text-xs">
          <span v-if="m.partOfSpeech">{{ m.partOfSpeech }}</span><label class="mr-auto"
            ><input type="radio" name="primary" :checked="m.primary" @change="primary(i)" /> Primary</label
          >
          <button type="button" class="text-primary disabled:opacity-40" :disabled="!i" @click="move(i, -1)">Up</button>
          <button type="button" class="text-primary disabled:opacity-40" :disabled="i === meanings.length - 1" @click="move(i, 1)">Down</button>
          <button type="button" class="text-destructive" @click="remove(i)">Remove</button>
        </div>
        <textarea
          v-model="m.text"
          :aria-label="'Definition ' + (i + 1)"
          placeholder="Definition"
          rows="2"
          maxlength="5000"
          class="w-full rounded-md border border-input bg-background p-2"
          @input="edited(m)"
        />
        <p v-if="m.provider" class="whitespace-pre-line break-all text-xs text-muted-foreground">{{ m.provider }}</p>
      </div>
      <button type="button" :disabled="looking || !draft.term" class="font-medium text-primary disabled:opacity-50" @click="lookup">
        {{ looking ? 'Looking up...' : 'Look up meanings' }}
      </button>
      <p class="text-xs text-muted-foreground">Enabled online dictionaries can receive this word.</p>
      <DictionaryNotice :notices="notices" :count="senses?.length" />
      <RouterLink v-if="needsSetup" class="block text-primary" to="/settings/account/vocabulary#dictionaries"
        >Set up a dictionary for this language</RouterLink
      >
      <p v-else-if="senses && !senses.length && !error">No definitions found.</p>
      <div v-if="senses?.length" class="max-h-64 space-y-2 overflow-auto rounded-md bg-muted p-3">
        <button type="button" class="text-primary" @click="pickAll">Add all meanings</button>
        <button
          v-for="(sense, i) in senses"
          :key="i"
          type="button"
          class="block w-full break-words py-1 text-left hover:underline"
          @click="pick(sense)"
        >
          {{ sense.partOfSpeech }} {{ sense.text }}<small class="block text-muted-foreground">{{ sense.provider }}</small>
        </button>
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
          <div v-for="word in duplicates" :key="word.id" class="flex flex-wrap justify-between gap-2">
            <button class="block text-left text-primary" @click="link(word)">
              Link to {{ word.term }} · {{ word.language || 'Unknown' }} · {{ word.definition || word.sources[0]?.deviceId }}</button
            ><button @click="ignore(word)">Keep separate</button>
          </div>
        </div>
      </section>
    </template>
  </article>
</template>
