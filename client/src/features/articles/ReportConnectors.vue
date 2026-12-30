<script setup lang="ts">
import { field, primary, button } from './composables/reports'
import { useConnectors } from './composables/useConnectors'
const {
  busy,
  error,
  alert,
  canCreate,
  canConnect,
  series,
  more,
  nextSeries,
  key,
  name,
  label,
  destination,
  automatic,
  days,
  endpoint,
  connectors,
  issued,
  receipt,
  existing,
  save,
  issue,
  dismiss,
  revoke,
  test,
} = useConnectors()
</script>
<template>
  <section class="mx-auto grid max-w-3xl gap-5 p-4 text-sm sm:p-6">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h1 class="text-xl font-semibold">Series and connectors</h1>
      <RouterLink :class="button" to="/articles">All articles</RouterLink>
    </header>
    <p v-if="error" ref="alert" tabindex="-1" role="alert" class="text-destructive">{{ error }}</p>
    <div class="grid gap-3 rounded-xl border bg-card p-4">
      <h2 class="text-base font-semibold">Report series</h2>
      <p class="text-muted-foreground">One issue per date. A correction to the same date creates another edition.</p>
      <ul class="grid max-h-64 gap-1 overflow-auto">
        <li v-for="s in series" :key="s.key" class="break-all">
          <RouterLink class="text-primary underline underline-offset-2" :to="{ name: 'articles', query: { series: s.key } }">{{ s.name }}</RouterLink>
          · <code>{{ s.key }}</code>
        </li>
      </ul>
      <button v-if="more" :disabled="busy" :class="button" @click="nextSeries">Load more</button>
      <form v-if="canCreate" class="grid gap-3 sm:grid-cols-2" @submit.prevent="save">
        <label class="grid gap-1">Stable key<input v-model.trim="key" :class="field" required placeholder="weekly-tracker" maxlength="80" /></label>
        <label class="grid gap-1">Display name<input v-model.trim="name" :class="field" required maxlength="160" /></label>
        <button :class="button" :disabled="busy">{{ existing ? 'Rename series' : 'Create series' }}</button>
      </form>
    </div>
    <template v-if="canConnect">
      <form class="grid gap-3 rounded-xl border bg-card p-4" @submit.prevent="issue">
        <h2 class="text-base font-semibold">New connector</h2>
        <label class="grid gap-1">Name<input v-model.trim="label" required maxlength="100" :class="field" /></label>
        <label class="grid gap-1"
          >Destination<select v-model="destination" :class="field">
            <option value="">Standalone articles and all existing series</option>
            <option v-for="s in series" :key="s.key" :value="s.key">{{ s.name }}</option>
          </select></label
        >
        <label v-if="canCreate && !destination" class="flex items-center gap-2"
          ><input v-model="automatic" type="checkbox" />Allow this connector to create new series</label
        >
        <label class="grid gap-1">Valid for days<input v-model.number="days" type="number" required min="1" max="365" :class="field" /></label>
        <button :disabled="busy || !!issued" :class="primary">Issue credential</button>
      </form>
      <div class="grid min-w-0 gap-3 rounded-xl border p-4">
        <h2 class="text-base font-semibold">Connect an assistant</h2>
        <p>Use this MCP endpoint and set the credential as a bearer token in the connector settings.</p>
        <code class="select-all break-all rounded-md bg-muted p-3">{{ endpoint }}</code>
        <template v-if="issued">
          <p>Copy the credential now. You will only see it once. Keep it out of the report and task instructions.</p>
          <code class="select-all break-all rounded-md bg-muted p-3">{{ issued.token }}</code>
          <div class="flex flex-wrap gap-2">
            <button :class="button" :disabled="busy" @click="test">Save a test article</button
            ><button :class="button" @click="dismiss">Hide credential</button>
          </div>
          <RouterLink v-if="receipt" class="text-primary" :to="receipt.url">Open test delivery · {{ receipt.status }}</RouterLink>
        </template>
        <h3 class="font-medium">Recurring task instructions</h3>
        <p class="rounded-lg bg-muted p-3">
          Keep the Make artifact. Send its complete Markdown, including all sources, to import_article with the report title, source, format markdown,
          seriesKey {{ issued?.seriesKey || destination || 'YOUR-SERIES-KEY' }}, original issueDate in YYYY-MM-DD format, and a unique deliveryId.
          Reuse that ID for retries. Use a fresh one for corrections. Return the receipt.
        </p>
        <p class="text-muted-foreground">Verify an unattended run on a test series before relying on scheduled delivery.</p>
      </div>
      <ul class="divide-y rounded-xl border">
        <li v-for="item in connectors" :key="item.id" class="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p class="font-medium">{{ item.name }}</p>
            <p class="text-muted-foreground">
              {{ item.seriesKey ?? 'All destinations' }} · Expires {{ new Date(item.expiresAt).toLocaleDateString() }}
            </p>
          </div>
          <button class="text-destructive" :disabled="busy" @click="revoke(item)">Revoke</button>
        </li>
      </ul>
    </template>
    <p v-else>API key permission is required to manage connectors.</p>
  </section>
</template>
