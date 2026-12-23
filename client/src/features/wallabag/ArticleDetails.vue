<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { Article } from '@bookorbit/types'
import { lockFields, useArticleDetails } from './composables/useArticleDetails'
const props = defineProps<{ item: Article }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const dialog = ref<HTMLDialogElement>()
onMounted(() => dialog.value?.showModal?.())
function changed() {
  emit('changed')
}
const { site, prefix, isLocked, draft, locked, rule, aliases, error, busy, sourceUrl, approvePublisher, useByline, valid, save } = useArticleDetails(
  props.item,
  changed,
)
function close() {
  if (!busy.value) emit('close')
}
const field = 'min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm disabled:opacity-60'
const button = 'rounded-lg border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50'
</script>
<template>
  <dialog
    ref="dialog"
    class="m-auto max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-xl border bg-card text-card-foreground backdrop:bg-foreground/30"
    aria-labelledby="article-details-title"
    @cancel.prevent="close"
  >
    <header class="space-y-2 p-5 text-sm">
      <h2 id="article-details-title" class="text-lg font-semibold">Article details</h2>
      <p v-if="item.source?.site" class="text-muted-foreground">{{ item.source.site }}</p>
      <a v-if="sourceUrl" :href="sourceUrl" target="_blank" rel="noopener noreferrer" class="break-all text-primary hover:underline">{{
        sourceUrl
      }}</a>
      <p v-if="item.source?.authors?.length">Original byline · {{ item.source.authors.join(', ') }}</p>
      <p v-if="item.authorAmbiguous" class="text-muted-foreground">More than one author matches this credit. Check the names before saving.</p>
    </header>
    <form class="space-y-4 text-sm" @submit.prevent="save">
      <div class="grid gap-4 px-5">
        <label class="grid gap-1">Title<input v-model="draft.title" maxlength="1000" :disabled="isLocked('title')" required :class="field" /></label>
        <label class="grid gap-1"
          >Authors, one per line<textarea v-model="draft.authors" :disabled="isLocked('authors')" :class="field" rows="2" />
        </label>
        <button v-if="!isLocked('authors') && !draft.authors.trim() && item.source?.authors?.length" type="button" :class="button" @click="useByline">
          Copy original byline for editing
        </button>
        <label class="grid gap-1"
          >Publisher<input v-model="draft.publisher" maxlength="500" :disabled="isLocked('publisher')" :class="field"
        /></label>
        <button
          v-if="!isLocked('publisher') && item.suggestedPublisher && draft.publisher !== item.suggestedPublisher"
          type="button"
          :class="button"
          @click="approvePublisher"
        >
          Use suggested publisher · {{ item.suggestedPublisher }}
        </button>
        <div v-if="draft.publisher.trim()" class="grid gap-3 rounded-lg border p-3">
          <label class="grid gap-1"
            >Apply publisher to<select v-model="rule" :class="field">
              <option value="once">Only this article</option>
              <option v-if="prefix" value="path">Under {{ prefix }}</option>
              <option v-if="sourceUrl" value="site">Across {{ site }}</option>
            </select></label
          >
          <p v-if="rule !== 'once'" class="text-muted-foreground">
            Use a publication path for sites that host multiple publishers. A saved article override takes priority.
          </p>
          <label class="grid gap-1">Publisher aliases, one per line<textarea v-model="aliases" :class="field" rows="2" /></label>
        </div>
        <label class="grid gap-1"
          >Description<textarea v-model="draft.description" maxlength="16000" :disabled="isLocked('description')" :class="field" rows="4" />
        </label>
        <div class="grid gap-4 sm:grid-cols-2">
          <label class="grid gap-1">Language<input v-model="draft.language" maxlength="100" :disabled="isLocked('language')" :class="field" /></label>
          <label class="grid gap-1"
            >Publication date<input
              v-model="draft.publishedDate"
              :disabled="isLocked('publishedYear')"
              :required="!!item.publishedDate"
              type="date"
              :class="field"
          /></label>
        </div>
        <p class="text-muted-foreground">Clear a lock below to edit its field. Manual changes are protected by default.</p>
        <fieldset class="flex flex-wrap gap-3 rounded-lg border p-3">
          <legend class="px-1 font-medium">Lock fields against automatic changes</legend>
          <label v-for="[key, label] in lockFields" :key="key" class="flex items-center gap-2"
            ><input v-model="locked" type="checkbox" :value="key" />{{ label }}</label
          >
        </fieldset>
        <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
      </div>
      <footer class="sticky bottom-0 flex justify-end gap-2 border-t bg-card p-4">
        <button type="button" :disabled="busy" :class="button" @click="close">Close</button>
        <button :disabled="!valid || busy" class="rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50">
          Save changes
        </button>
      </footer>
    </form>
  </dialog>
</template>
