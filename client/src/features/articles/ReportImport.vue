<script setup lang="ts">
import { useReportImport } from './composables/useReportImport'
import { field, primary, button } from './composables/reports'
const previewHead = `<!doctype html><meta name="color-scheme" content="light dark"><style>
body{font:1rem/1.55 system-ui;margin:1rem;overflow-wrap:anywhere}
img,svg{max-width:100%;height:auto}
pre{white-space:pre-wrap}
table{border-collapse:collapse;width:100%}
th,td{border:1px solid;padding:.25rem;text-align:start}
</style>`
const {
  filename,
  title,
  source,
  format,
  body,
  sourceUrl,
  key,
  date,
  seriesName,
  preview,
  mode,
  selected,
  last,
  replies,
  issueId,
  choose,
  drop,
  inspect,
  save,
  series,
  more,
  nextSeries,
  canCreate,
  error,
  busy,
  alert,
} = useReportImport()
</script>
<template>
  <form class="mx-auto grid w-full max-w-4xl gap-4 p-4 sm:p-6" @submit.prevent="save" @dragover.prevent @drop.prevent="drop">
    <header class="flex items-center justify-between gap-4">
      <h1 class="text-xl font-semibold">{{ issueId ? 'Add an edition' : 'Import article' }}</h1>
      <RouterLink :class="button" to="/articles">Cancel</RouterLink>
    </header>
    <p v-if="error" ref="alert" tabindex="-1" role="alert" class="text-sm text-destructive">{{ error }}</p>
    <fieldset class="grid min-w-0 gap-4" :disabled="busy">
      <label
        class="grid cursor-pointer gap-1 rounded-xl border border-dashed bg-muted/40 p-4 text-sm focus-within:outline-2 focus-within:outline-primary"
      >
        <span class="font-medium">{{ filename ? 'Choose another file' : 'Choose or drop a file' }}</span>
        <input type="file" accept=".md,.markdown,.html,.htm" class="sr-only" @change="choose" />
        <span class="break-all text-muted-foreground" role="status">{{ filename ? 'Loaded ' + filename : 'Markdown or HTML up to 512 KiB' }}</span>
      </label>
      <label class="grid gap-1 text-sm">Source link<input v-model.trim="sourceUrl" type="url" :class="field" placeholder="https://…" /></label>
      <p class="text-xs text-muted-foreground">
        Leave the text empty to extract a public page. For a shared chat, keep the link and paste the transcript with speaker labels or a JSON
        messages array.
      </p>
      <div class="flex flex-wrap gap-2">
        <select v-model="format" aria-label="Format" :class="field">
          <option value="markdown">Markdown</option>
          <option value="html">HTML</option>
        </select>
        <select v-model="mode" aria-label="Conversation import" :class="field">
          <option value="document">Document</option>
          <option value="final">Edit final answer</option>
          <option value="select">Select replies</option>
          <option value="all">Conversation with speakers</option>
        </select>
      </div>
      <textarea
        v-model="body"
        aria-label="Document text"
        rows="8"
        :class="field"
        class="w-full font-mono"
        placeholder="Paste a report, transcript, or static artifact here."
      />
      <template v-if="mode !== 'document'">
        <p v-if="!replies.length" class="text-sm text-muted-foreground">
          Start each response with Assistant, Claude, or ChatGPT followed by a colon.
        </p>
        <textarea v-if="mode === 'final'" v-model="last" aria-label="Final answer" :class="field" rows="6" />
        <div v-if="mode === 'select'" class="max-h-64 space-y-2 overflow-auto">
          <label v-for="(reply, index) in replies" :key="index" class="flex items-start gap-2 rounded-lg border p-3 text-sm"
            ><input v-model="selected" type="checkbox" :value="index" /> <span class="whitespace-pre-wrap break-all">{{ reply.body }}</span></label
          >
        </div>
      </template>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="grid gap-1 text-sm">Title<input v-model.trim="title" :class="field" required maxlength="300" /></label>
        <label class="grid gap-1 text-sm">Source<input v-model.trim="source" :class="field" required maxlength="100" /></label>
        <template v-if="!issueId">
          <label class="grid gap-1 text-sm"
            >Series key<input
              v-model.trim="key"
              list="report-series"
              :class="field"
              placeholder="Leave blank for a standalone article"
              pattern="[a-z0-9][a-z0-9_\-]{0,79}"
          /></label>
          <datalist id="report-series">
            <option v-for="s in series" :key="s.key" :value="s.key">{{ s.name }}</option>
          </datalist>
          <label class="grid gap-1 text-sm">Issue date<input v-model="date" type="date" :required="!!key" :class="field" /></label>
          <button v-if="more" type="button" :class="button" @click="nextSeries">Load more series</button>
          <label v-if="canCreate && key && !series.some((s) => s.key === key)" class="grid gap-1 text-sm"
            >Name for a new series<input v-model.trim="seriesName" :class="field" maxlength="160"
          /></label>
        </template>
      </div>
      <p v-if="key || issueId" class="text-xs text-muted-foreground">
        Changed content for the same issue creates an independent edition. Previous highlights and progress stay with the original.
      </p>
      <button type="button" :class="button" @click="inspect">{{ busy ? 'Working…' : 'Preview article' }}</button>
      <template v-if="preview">
        <p v-for="warning in preview.warnings" :key="warning" class="text-sm" role="status">{{ warning }}</p>
        <iframe
          title="Offline article preview"
          sandbox=""
          referrerpolicy="no-referrer"
          class="h-96 w-full rounded-xl border bg-background"
          :srcdoc="previewHead + preview.html"
        />
        <button :class="primary" type="submit">Save to BookOrbit</button>
      </template>
    </fieldset>
  </form>
</template>
