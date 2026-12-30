<script setup lang="ts">
import DictionaryNotice from './DictionaryNotice.vue'
import { ArrowLeft, ArrowUp, ArrowDown, Trash2, BookOpenText } from '@lucide/vue'
import { useVocabularySettings } from './composables/useVocabularySettings'
const props = defineProps<{ manageShared?: boolean }>()
const {
  allowed,
  admin,
  settings,
  files,
  url,
  catalog,
  installFromUrl,
  installCatalog,
  updateDictionary,
  status,
  ordered,
  noSource,
  progress,
  busy,
  notice,
  error,
  language,
  load,
  save,
  toggle,
  move,
  install,
  remove,
  cancel,
  retry,
  resume,
  refresh,
} = useVocabularySettings(props.manageShared)
</script>
<template>
  <main class="text-sm text-foreground">
    <div class="mx-auto max-w-4xl space-y-5 px-4 py-5 sm:px-8">
      <RouterLink to="/vocabulary" class="inline-flex items-center gap-2 text-primary"><ArrowLeft class="size-4" />Vocabulary</RouterLink>
      <h1 class="flex items-center gap-3 text-2xl font-semibold">
        <BookOpenText class="size-6 text-primary" />{{ manageShared ? 'Shared dictionaries' : 'Vocabulary settings' }}
      </h1>
      <p v-if="!allowed || (manageShared && !admin)" role="alert">Vocabulary access is required.</p>
      <p v-else-if="!settings && !error">Loading settings…</p>
      <div v-else-if="!settings" role="alert">{{ error }} <button class="text-primary" @click="load">Try again</button></div>
      <form
        v-if="allowed && settings && (!manageShared || admin)"
        class="space-y-5 [&_section]:space-y-4 [&_section]:rounded-xl [&_section]:border [&_section]:border-border [&_section]:bg-card [&_section]:p-5 [&_h2]:text-base [&_h2]:font-semibold [&_p]:text-muted-foreground [&_select]:mt-1 [&_select]:w-full [&_select]:rounded-md [&_select]:border [&_select]:border-input [&_select]:bg-background [&_select]:p-2 [&_input:not([type=checkbox])]:mt-1 [&_input:not([type=checkbox])]:w-full [&_input:not([type=checkbox])]:rounded-md [&_input:not([type=checkbox])]:border [&_input:not([type=checkbox])]:border-input [&_input:not([type=checkbox])]:bg-background [&_input:not([type=checkbox])]:p-2 [&_button:disabled]:opacity-40"
        @submit.prevent="save"
      >
        <section v-if="!manageShared">
          <h2>Imports and updates</h2>
          <div class="grid gap-4 sm:grid-cols-2">
            <label
              >Default language code<input v-model.trim="settings.defaultLanguage" maxlength="40" placeholder="For example, en or fr-CA"
            /></label>
            <label
              >When better information arrives<select v-model="settings.refresh">
                <option value="auto">Refresh automatic values</option>
                <option value="missing">Fill missing values only</option>
                <option value="review">Review changes first</option>
              </select></label
            >
            <label
              >Definitions on import and sync<select v-model="settings.strategy">
                <option value="all-context">Save all, choose primary from passage</option>
                <option value="context">Save only the contextual meaning</option>
                <option value="all">Save all in dictionary order</option>
                <option value="first">Save the first meaning</option>
                <option value="review">Review before saving</option>
                <option value="off">Skip definitions</option>
              </select></label
            >
            <label
              >Without a passage or AI selection<select v-model="settings.fallback">
                <option value="all">Save all with the first as primary</option>
                <option value="first">Save the first meaning</option>
                <option value="review">Review suggestions</option>
                <option value="blank">Leave blank</option>
              </select></label
            >
            <label
              >Possible duplicates<select v-model="settings.duplicates">
                <option value="review">Suggest for review</option>
                <option value="separate">Keep separate</option>
                <option value="link">Link confident matches automatically</option>
              </select></label
            >
          </div>
          <p>
            Explicit languages take priority, followed by the linked book and then your default. Personal edits and cleared fields stay protected.
          </p>
          <label class="flex items-center gap-2"
            ><input v-model="settings.autoExisting" type="checkbox" />Process previously imported words automatically</label
          >
          <p>
            {{ progress?.olderBlanks ?? 'Some' }} older entries have blanks that may include deliberate clears. To choose words yourself, use Organize
            or export in your collection and select Fill missing details.
          </p>
        </section>
        <section v-if="!manageShared">
          <h2>KOReader sharing limits</h2>
          <p>
            Each device can share less. Changes apply to future uploads. Remove saved passages under Device imports and privacy in your collection.
          </p>
          <div class="grid gap-3 sm:grid-cols-2">
            <label><input v-model="settings.titles" type="checkbox" /> Book titles</label>
            <label><input v-model="settings.dates" type="checkbox" /> Lookup dates</label>
            <label><input v-model="settings.context" type="checkbox" /> Selected text and passages</label>
            <label><input v-model="settings.counters" type="checkbox" /> Review counters</label>
          </div>
        </section>
        <section id="dictionaries">
          <template v-if="!manageShared">
            <h2>Dictionaries</h2>
            <label class="block"
              >Lookup order<select v-model="settings.combination">
                <option value="local">Combine local results, then try online if none match</option>
                <option value="first">Stop at the first dictionary with results</option>
                <option value="merge">Combine every enabled source</option>
              </select></label
            >
            <p>Online sources receive the word. Book titles, passages and notes stay out of dictionary requests.</p>
            <p v-if="noSource" role="status" class="rounded-md bg-muted p-3">
              Enable an online dictionary or install a local one below. Words can sync without definitions.
            </p>
            <RouterLink v-if="admin" class="block text-primary" to="/settings/admin/dictionaries">Manage shared dictionaries</RouterLink>
          </template>
          <p v-else>Installed dictionaries are available to all readers with vocabulary access. Each reader can choose which ones to use.</p>
          <ul class="divide-y divide-border">
            <li v-for="(d, i) in ordered" :key="d.id" class="flex items-center gap-1 py-3 sm:gap-2">
              <div class="min-w-0 flex-1 space-y-1">
                <label class="flex items-center gap-2 font-medium">
                  <input
                    v-if="!manageShared"
                    type="checkbox"
                    :checked="!settings.disabled.includes(d.id)"
                    :disabled="!d.ready"
                    @change="toggle(d.id)"
                  />
                  <span class="break-words">{{ d.name }}</span>
                </label>
                <small class="block text-muted-foreground">{{ d.scope }} · {{ d.language === '*' ? 'Multiple languages' : d.language }}</small>
                <div
                  v-if="d.scope !== 'online'"
                  role="status"
                  class="break-words text-xs"
                  :class="d.error ? 'text-destructive' : 'text-muted-foreground'"
                >
                  {{ status(d) }}
                  <progress
                    v-if="d.progress"
                    class="mt-2 block h-2 w-full accent-primary"
                    :aria-label="d.progress.phase + ' ' + d.name"
                    :max="d.progress.total"
                    :value="d.progress.total ? d.progress.completed : undefined"
                  />
                  <span v-if="d.ready && d.progress">Current edition remains available.</span>
                </div>
                <div v-if="d.checkedAt && !d.progress && (manageShared || d.scope === 'personal')" class="text-xs text-muted-foreground">
                  Checked {{ new Date(d.checkedAt).toLocaleDateString() }}
                  <span v-if="d.checkError || d.updateError" class="block text-destructive">{{ d.updateError || d.checkError }}</span>
                  <button
                    v-if="d.updateAvailable || d.updateError"
                    type="button"
                    class="block py-1 font-medium text-primary"
                    :disabled="busy"
                    @click="updateDictionary(d)"
                  >
                    Install update
                  </button>
                </div>
              </div>
              <button v-if="!manageShared" type="button" class="p-2" :aria-label="'Move ' + d.name + ' up'" :disabled="!i" @click="move(i, -1)">
                <ArrowUp class="size-4" />
              </button>
              <button
                v-if="!manageShared"
                type="button"
                class="p-2"
                :aria-label="'Move ' + d.name + ' down'"
                :disabled="i === ordered.length - 1"
                @click="move(i, 1)"
              >
                <ArrowDown class="size-4" />
              </button>
              <button
                v-if="d.scope === 'personal' || (manageShared && admin && d.scope === 'shared')"
                type="button"
                class="p-2 text-destructive"
                :aria-label="'Remove ' + d.name"
                :disabled="busy"
                @click="remove(d)"
              >
                <Trash2 class="size-4" />
              </button>
            </li>
          </ul>
          <div class="space-y-2">
            <h3 class="font-semibold">Dictionary catalog</h3>
            <p class="text-xs">
              Install a local copy from
              <a href="https://www.reader-dict.com" class="text-primary underline" target="_blank" rel="noopener noreferrer">reader.dict</a>, based on
              Wiktionary. Full editions include etymologies. BookOrbit checks downloads daily and waits for you to install updates.
            </p>
            <ul class="divide-y divide-border rounded-lg border border-border px-3">
              <li v-for="item in catalog" :key="item.id" class="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <span class="font-medium">{{ item.name }}</span><span class="block text-xs text-muted-foreground"
                    >{{ item.edition === 'full' ? 'Full' : 'Without etymologies' }} · About {{ item.size }} MiB</span
                  >
                </div>
                <span v-if="item.installed" class="text-xs text-muted-foreground">{{
                  item.installed.error ? 'Check error above' : item.installed.ready ? 'Installed' : 'Installing…'
                }}</span>
                <button
                  v-else
                  type="button"
                  class="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground"
                  :disabled="busy"
                  :aria-label="'Install ' + item.name + (item.edition === 'full' ? ' full' : ' without etymologies')"
                  @click="installCatalog(item)"
                >
                  Install
                </button>
              </li>
            </ul>
          </div>
          <details class="rounded-lg bg-muted/50 p-3">
            <summary class="cursor-pointer font-medium">Install from a URL, ZIP or StarDict files</summary>
            <div class="mt-3 space-y-3">
              <label class="block">Dictionary language code<input v-model.trim="language" maxlength="40" placeholder="en" /></label>
              <label class="block"
                >Public ZIP download URL<input
                  v-model.trim="url"
                  type="url"
                  maxlength="2048"
                  placeholder="https://example.org/dictionary.zip"
                  @keydown.enter.prevent="installFromUrl"
              /></label>
              <p class="text-xs">
                Use a permanent public HTTPS link. The server stores it to check for updates. Keep passwords and access tokens out of the URL.
              </p>
              <button
                type="button"
                :disabled="busy || !url || !language"
                class="rounded-md border border-border bg-background px-3 py-2"
                @click="installFromUrl"
              >
                Download and install
              </button>
              <p class="border-t border-border pt-3">
                Or choose a single ZIP, or matching .ifo, .idx or .idx.gz and .dict or .dict.dz files. Include .syn when supplied. Maximum 256 MiB per
                file. Manual uploads do not check for updates.
              </p>
              <input ref="files" type="file" multiple aria-label="StarDict files" accept=".zip,.ifo,.idx,.gz,.dict,.dz,.syn" />
              <button type="button" :disabled="busy" class="rounded-md border border-border bg-background px-3 py-2" @click="install">
                {{ busy ? 'Working…' : 'Upload and install' }}
              </button>
            </div>
          </details>
        </section>
        <section v-if="!manageShared">
          <h2>Context-aware meanings</h2>
          <p>
            BookOrbit uses the fast model in the server’s AI settings. This can be a local or cloud provider. It receives only the word, its language,
            a passage and possible meanings.
          </p>
          <p v-if="progress && !progress.ai.available">Vocabulary AI is unavailable on this server. Your fallback will apply.</p>
          <label class="flex items-center gap-2"
            ><input v-model="settings.aiPassages" type="checkbox" :disabled="!settings.context" />Allow the configured AI provider to use saved
            passages</label
          >
          <p v-if="!settings.context">Passage sharing is off. AI selection is paused.</p>
          <div class="grid gap-4 sm:grid-cols-2">
            <label
              >Monthly budget in USD for priced models<input
                v-model.number="settings.maxDollars"
                type="number"
                required
                min="0"
                step="0.0001"
                max="100000"
            /></label>
            <label
              >Monthly requests for unpriced models<input v-model.number="settings.maxRequests" type="number" required min="0" max="1000000"
            /></label>
          </div>
          <label class="block"><input v-model="settings.resume" type="checkbox" /> Resume pending lookups automatically each month</label>
          <p v-if="progress">
            This month ·
            {{
              progress.ai.priced
                ? '$' + progress.ai.dollars.toFixed(4) + ' of $' + progress.ai.budget
                : progress.ai.requests + ' of ' + progress.ai.limit + ' requests'
            }}
            · Resets {{ progress.ai.reset }} in server time
          </p>
        </section>
        <section v-if="!manageShared" id="processing">
          <div class="flex items-center justify-between">
            <h2>Processing</h2>
            <button type="button" class="text-primary" @click="refresh">Refresh</button>
          </div>
          <DictionaryNotice :notices="progress?.notices" />
          <template v-if="progress">
            <div class="flex flex-wrap gap-3">
              <span>{{ progress.queued }} queued</span><span>{{ progress.processed }} processed</span
              ><span>{{ progress.pending }} waiting for AI</span><span>{{ progress.failed }} failed</span
              ><span>{{ progress.canceled }} canceled</span>
            </div>
            <div class="flex flex-wrap gap-4 font-medium text-primary">
              <RouterLink v-if="progress.review" to="/vocabulary?issue=review">Review {{ progress.review }} suggestions</RouterLink>
              <RouterLink v-if="settings.duplicates !== 'separate'" to="/vocabulary?issue=duplicates">Review duplicates</RouterLink>
              <button v-if="progress.queued || progress.pending" type="button" :disabled="busy" @click="cancel">Cancel pending work</button>
              <button v-if="progress.failed || progress.canceled" type="button" :disabled="busy" @click="retry">Retry failed and canceled</button>
              <button v-if="progress.pending" type="button" :disabled="busy" @click="resume">Resume AI lookups</button>
            </div></template
          >
        </section>
        <div class="sticky bottom-0 flex items-center justify-between gap-3 border-t border-border bg-background py-4">
          <span v-if="error" role="alert" class="text-destructive">{{ error }}</span><span v-else role="status">{{ notice }}</span>
          <button v-if="!manageShared" class="shrink-0 rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground" :disabled="busy">
            {{ busy ? 'Working…' : 'Save settings' }}
          </button>
        </div>
      </form>
    </div>
  </main>
</template>
