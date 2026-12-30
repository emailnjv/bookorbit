<script setup lang="ts">
import { VOCABULARY_FORMATS, type VocabularyFilter } from '@bookorbit/types'
import { useVocabularyJobs } from './composables/useVocabularyJobs'
import { dateLabel } from './vocabulary'
const props = defineProps<{ scope: VocabularyFilter }>()
const emit = defineEmits<{ refresh: [] }>()
const { selection, job, action, format, notes, context, value, error, busy, preview, poll, start, download, close, cancel } = useVocabularyJobs(
  () => props.scope,
  () => emit('refresh'),
)
</script>
<template>
  <div class="space-y-2 text-sm">
    <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
    <button v-if="!selection" :disabled="busy" class="rounded-md border border-border bg-card px-3 py-2 font-medium hover:bg-muted" @click="preview">
      Organize or export {{ scope.ids?.length ? scope.ids.length + ' selected' : 'all results' }}
    </button>
    <section v-else class="space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 class="font-semibold">{{ selection.total }} words · {{ selection.sample.join(', ') }}</h2>
      <p class="text-xs text-muted-foreground">Selection expires {{ dateLabel(selection.expiresAt) }}</p>
      <form v-if="!job" class="space-y-3" @submit.prevent="start">
        <div class="flex flex-wrap items-center gap-3">
          <select v-model="action" aria-label="Action" class="rounded-md border border-input bg-background p-2">
            <option value="export">Export</option>
            <option value="tag">Add tag</option>
            <option value="language">Assign language</option>
            <option value="fill">Fill missing details</option>
            <option value="match">Confirm unique title matches</option>
            <option value="archive">Archive</option>
            <option value="restore">Restore</option>
          </select>
          <input
            v-if="action === 'tag' || action === 'language'"
            v-model.trim="value"
            :placeholder="action === 'tag' ? 'Tag' : 'Language code'"
            required
            maxlength="64"
            class="rounded-md border border-input bg-background p-2"
          />
          <template v-if="action === 'fill'">
            <select v-model="value" aria-label="Details to fill" class="rounded-md border border-input bg-background p-2">
              <option value="">Language and definitions</option>
              <option value="language">Language only</option>
              <option value="definitions">Definitions only</option>
            </select>
            <p>{{ selection.missingLanguages }} missing languages · {{ selection.missingDefinitions }} missing definitions</p>
          </template>
          <template v-if="action === 'export'">
            <select v-model="format" aria-label="File format" class="rounded-md border border-input bg-background p-2">
              <option v-for="f in VOCABULARY_FORMATS" :key="f" :value="f">{{ f.toUpperCase() }}</option>
            </select>
            <label><input v-model="notes" type="checkbox" /> Include notes</label>
            <label><input v-model="context" type="checkbox" /> Include passages and selected text</label>
          </template>
        </div>
        <p class="text-xs text-muted-foreground">
          {{
            action === 'export'
              ? 'Unchecked fields are omitted. JSON includes every source. CSV and TSV show the first source and total count.'
              : action === 'fill'
                ? 'Queue language and definition processing for blank fields only. Older blank fields may include deliberate clears.'
                : 'Changes apply to the previewed selection. Words edited since the preview will be skipped.'
          }}
        </p>
        <div class="flex gap-3">
          <button :disabled="!selection.total || busy" class="rounded-md bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50">
            Confirm {{ action }}</button
          ><button type="button" :disabled="busy" @click="close">Close</button>
        </div>
      </form>
      <div v-else class="flex flex-wrap items-center gap-3" aria-live="polite">
        <progress :value="job.processed" :max="job.total" /><span
          >{{ job.state }} · {{ job.processed }} / {{ job.total }} · {{ job.skipped }} skipped</span
        >
        <RouterLink v-if="action === 'fill' && job.state === 'ready'" class="text-primary" to="/settings/account/vocabulary#processing"
          >View processing progress</RouterLink
        >
        <button v-if="job.format && job.state === 'ready'" class="text-primary" :disabled="busy" @click="download">Download {{ job.format }}</button>
        <button v-if="job.state === 'running' && error" @click="poll">Retry status</button>
        <button v-if="job.state === 'running' || job.format" :disabled="busy" @click="cancel">
          {{ job.state === 'running' ? 'Cancel' : 'Remove export' }}
        </button>
        <button v-if="job.state !== 'running'" @click="close">Close</button>
      </div>
    </section>
  </div>
</template>
