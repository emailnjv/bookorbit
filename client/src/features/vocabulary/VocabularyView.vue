<script setup lang="ts">
import DictionaryNotice from './DictionaryNotice.vue'
import { BookOpenText, Plus, Star, Settings } from '@lucide/vue'
import VocabularyDevices from './VocabularyDevices.vue'
import VocabularyActions from './VocabularyActions.vue'
import VocabularyEntry from './VocabularyEntry.vue'
import VocabularyOverview from './VocabularyOverview.vue'
import { useVocabulary } from './composables/useVocabulary'
import { issues } from './vocabulary'
const {
  allowed,
  fields,
  scope,
  entryId,
  overview,
  stats,
  info,
  page,
  back,
  selected,
  error,
  loading,
  grain,
  groupPage,
  timezone,
  apply,
  reset,
  collection,
  summary,
  open,
  add,
  saved,
  next,
  previous,
  drill,
  group,
  purge,
  moreGroups,
  fewerGroups,
  reload,
} = useVocabulary()
</script>
<template>
  <main class="mx-auto h-full w-full max-w-screen-2xl space-y-4 overflow-y-auto p-3 pb-16 text-foreground sm:p-6">
    <p v-if="!allowed" role="alert">Vocabulary access is required.</p>
    <template v-else>
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <BookOpenText class="size-5 text-primary" />
          <h1 class="text-xl font-semibold">Vocabulary</h1>
          <RouterLink
            to="/settings/account/vocabulary"
            aria-label="Vocabulary settings"
            title="Vocabulary settings"
            class="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground"
            ><Settings class="size-4"
          /></RouterLink>
        </div>
        <nav v-if="info?.toolsEnabled" aria-label="Vocabulary" class="flex gap-1 rounded-lg bg-muted p-1 text-sm">
          <button class="rounded-md px-3 py-1.5" :class="!overview ? 'bg-card shadow-sm' : ''" @click="collection">Collection</button>
          <button class="rounded-md px-3 py-1.5" :class="overview ? 'bg-card shadow-sm' : ''" @click="summary">Overview</button>
        </nav>
        <button class="flex items-center gap-1 rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground" @click="add">
          <Plus class="size-4" />Add word
        </button>
      </header>
      <DictionaryNotice v-if="!entryId" :notices="info?.notices" />
      <form class="space-y-3 rounded-xl border border-border bg-card p-3 text-sm" @submit.prevent="apply">
        <div class="flex flex-wrap items-center gap-2">
          <input
            v-model="fields.q"
            type="search"
            aria-label="Search vocabulary"
            placeholder="Search words, meanings or titles"
            maxlength="180"
            class="min-w-44 flex-1 rounded-md border border-input bg-background p-2"
          />
          <select v-model="fields.issue" aria-label="Coverage" class="rounded-md border border-input bg-background p-2">
            <option value="">Any coverage</option>
            <option v-for="(label, id) in issues" :key="id" :value="id">{{ label }}</option>
          </select>
          <button class="rounded-md bg-primary px-4 py-2 text-primary-foreground">Apply</button>
          <button type="button" class="px-2 text-muted-foreground" @click="reset">Reset</button>
        </div>
        <p v-if="scope.also?.length" class="text-xs text-muted-foreground">
          Also filtered by {{ scope.also.map((i) => issues[i]).join(', ') }}. Apply or reset to clear these extra filters.
        </p>
        <details
          :open="
            !!(fields.language || fields.tag || fields.from || fields.until || fields.bookId || fields.deviceId || fields.favorite || fields.archived)
          "
        >
          <summary class="cursor-pointer font-medium text-primary">More filters</summary>
          <div class="mt-2 grid grid-cols-2 items-end gap-2 sm:grid-cols-3 xl:grid-cols-6">
            <label
              >Language<input v-model="fields.language" placeholder="Code" class="w-full rounded-md border border-input bg-background p-2"
            /></label>
            <label>Tag<input v-model="fields.tag" class="w-full rounded-md border border-input bg-background p-2" /></label>
            <label
              >Device<select v-model="fields.deviceId" class="w-full rounded-md border border-input bg-background p-2">
                <option value="">All devices</option>
                <option v-for="d in info?.devices" :key="d.deviceId" :value="d.deviceId">{{ d.deviceId }}</option>
              </select></label
            >
            <label
              >Book or article<select v-model="fields.bookId" class="w-full rounded-md border border-input bg-background p-2">
                <option value="">All titles</option>
                <option v-for="b in info?.books" :key="b.value" :value="b.value">{{ b.label }}</option>
              </select></label
            >
            <label>Added from<input v-model="fields.from" type="date" class="w-full rounded-md border border-input bg-background p-2" /></label>
            <label>Through<input v-model="fields.until" type="date" class="w-full rounded-md border border-input bg-background p-2" /></label>
            <label><input v-model="fields.favorite" type="checkbox" true-value="true" false-value="" /> Favorites only</label>
            <label><input v-model="fields.archived" type="checkbox" true-value="true" false-value="" /> Archived only</label>
          </div>
        </details>
      </form>
      <p v-if="error" role="alert" class="text-destructive">{{ error }} <button class="underline" @click="reload">Retry</button></p>
      <p v-if="loading" role="status" class="text-sm text-muted-foreground">Loading vocabulary...</p>
      <VocabularyActions v-if="info?.toolsEnabled" :scope="scope" @refresh="reload" />
      <VocabularyDevices v-if="info?.devices.length" :devices="info.devices" @drill="drill" @purge="purge" />
      <VocabularyOverview
        v-if="overview && stats"
        v-model:grain="grain"
        :stats="stats"
        :timezone="timezone"
        :group-page="groupPage"
        :archived="!!scope.archived"
        @group="group"
        @drill="drill"
        @more="moreGroups"
        @back="fewerGroups"
      />
      <div v-if="!overview" class="grid items-start gap-4" :class="entryId ? 'lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]' : ''">
        <section class="min-w-0 rounded-xl border border-border bg-card" :class="entryId ? 'hidden lg:block' : ''">
          <h2 class="border-b border-border px-4 py-3 text-sm font-medium">
            {{ info?.total ?? 0 }} {{ scope.archived ? 'archived' : 'active' }} words
          </h2>
          <p v-if="page && !page.items.length" class="p-6 text-sm text-muted-foreground">
            No words here yet. Add a word, adjust your filters, or open BookOrbit → Vocabulary in KOReader to import a list.
          </p>
          <ul class="divide-y divide-border">
            <li
              v-for="word in page?.items"
              :key="word.id"
              class="flex items-center gap-3 px-4 hover:bg-muted/50"
              :class="entryId === word.id ? 'bg-muted' : ''"
            >
              <input
                v-model="selected"
                :value="word.id"
                type="checkbox"
                :aria-label="'Select ' + word.term"
                :disabled="selected.length >= 200 && !selected.includes(word.id)"
              />
              <button class="min-w-0 flex-1 py-3 text-left" @click="open(word)">
                <span class="flex items-center gap-2"
                  ><Star v-if="word.favorite" class="size-4 shrink-0 text-primary" /><strong class="truncate font-serif text-lg">{{
                    word.label ? word.term + ' · ' + word.label : word.term
                  }}</strong
                  ><span class="text-xs uppercase text-muted-foreground">{{ word.language }}</span></span
                >
                <span class="block truncate text-sm">{{ word.definition || 'Add a definition' }}</span>
                <span class="mt-1 block truncate text-xs text-muted-foreground"
                  >{{
                    word.encounters?.at(-1)?.title ||
                    word.encounters?.at(-1)?.kind ||
                    word.sources[0]?.sourceTitle ||
                    word.domains?.join(' · ') ||
                    'Unknown title'
                  }}
                  · {{ word.tags.join(' · ') || new Date(word.firstSeenAt).toLocaleDateString() }}</span
                >
              </button>
            </li>
          </ul>
          <div v-if="page?.nextCursor || back.length" class="flex justify-between border-t border-border p-3 text-sm text-primary">
            <button :disabled="loading || !back.length" class="disabled:opacity-40" @click="previous">Previous</button>
            <button :disabled="loading || !page?.nextCursor" class="disabled:opacity-40" @click="next">Next</button>
          </div>
        </section>
        <VocabularyEntry v-if="entryId" :id="entryId" :key="entryId" :devices="info?.devices || []" @saved="saved" @close="collection" />
      </div>
    </template>
  </main>
</template>
