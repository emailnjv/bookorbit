<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { Article } from '@bookorbit/types'
import { useArticleReview } from './composables/useArticleReview'
const props = defineProps<{ item: Article }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const dialog = ref<HTMLDialogElement>()
onMounted(() => dialog.value?.showModal?.())
const { preview, choices, resume, context, busy, error, load, ready, unavailable, selectResume, accept, cancel } = useArticleReview(
  props.item.bookId,
  () => emit('changed'),
)
function close() {
  if (!busy.value) emit('close')
}
const button = 'rounded-lg border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50'
</script>
<template>
  <dialog
    ref="dialog"
    aria-labelledby="review-title"
    class="m-auto max-h-[90dvh] w-full max-w-3xl overflow-y-auto rounded-xl border bg-card text-card-foreground backdrop:bg-foreground/30"
    @cancel.prevent="close"
  >
    <div class="space-y-4 p-5">
      <h2 id="review-title" class="text-lg font-semibold">Review replacement · {{ item.title }}</h2>
      <p class="text-sm text-muted-foreground">
        This preview does not record reading activity. Your current file and saved positions remain in place until you accept.
      </p>
      <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
      <button v-if="error" :class="button" @click="load">Refresh comparison</button>
      <p v-if="busy" role="status">Working…</p>
      <template v-if="preview">
        <p v-if="unavailable" class="text-destructive" role="alert">
          Some records cannot be recovered. The replacement is blocked. Defer or cancel to keep your current copy.
        </p>
        <fieldset v-for="p in preview.positions" :key="p.id" class="space-y-2 rounded-lg border p-3 text-sm">
          <legend class="px-1 font-medium">Saved highlight</legend>
          <blockquote class="break-words">{{ p.quote }}</blockquote>
          <p v-if="!p.matches.length">No matching passage</p>
          <p v-else-if="p.matches.length === 1" class="text-muted-foreground">One match · {{ context(p.matches[0]!, p.quote) }}</p>
          <template v-else>
            <p class="font-medium">Select the correct passage</p>
            <label v-for="at in p.matches" :key="at" class="flex cursor-pointer items-start gap-2 rounded-lg bg-muted p-3">
              <input v-model="choices[p.id]" type="radio" :name="'match-' + p.id" :value="at" class="mt-1" />
              <span class="min-w-0 break-words">{{ at + 1 }} · {{ context(at, p.quote) }}</span>
            </label>
          </template>
        </fieldset>
        <div v-if="preview.resume" class="space-y-2 text-sm">
          <p class="font-medium">Saved reading position · {{ preview.resume.percentage }}%</p>
          <p>Click or select the text where you want to resume. You can also move the cursor with the arrow keys.</p>
          <p v-if="resume != null" class="rounded-lg bg-muted p-3" aria-live="polite">Resume here · {{ context(resume) }}</p>
        </div>
        <textarea
          v-if="preview.resume"
          readonly
          aria-label="Replacement text"
          :value="preview.text"
          class="h-64 w-full rounded-lg border bg-background p-3"
          @click="selectResume"
          @select="selectResume"
          @keyup.left="selectResume"
          @keyup.right="selectResume"
          @keyup.up="selectResume"
          @keyup.down="selectResume"
        />
        <p v-else class="max-h-64 overflow-auto rounded-lg border p-3 whitespace-pre-wrap">{{ preview.text }}</p>
      </template>
    </div>
    <footer class="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t bg-card p-4">
      <button :disabled="busy" :class="button" @click="close">Defer</button>
      <button v-if="preview" :disabled="busy" :class="button" @click="cancel">Cancel replacement</button>
      <button :disabled="busy || !ready" class="rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50" @click="accept">
        Accept replacement
      </button>
    </footer>
  </dialog>
</template>
