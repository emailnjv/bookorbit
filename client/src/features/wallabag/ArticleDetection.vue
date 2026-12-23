<script setup lang="ts">
import { Permission } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useArticleDetection, statusLabel } from './composables/useArticleDetection'

const props = defineProps<{ bookId?: number }>()
const emit = defineEmits<{ changed: [] }>()
const { hasPermission } = usePermissions()
const { page, busy, message, draft, open, cursors, scan, bulk, browse, review, stop } = useArticleDetection(props.bookId, () => emit('changed'))
const btn = 'rounded-lg border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50'
</script>
<template>
  <section v-if="hasPermission(Permission.WallabagSync)" class="space-y-2 text-sm" aria-label="Article author detection">
    <div class="flex flex-wrap items-center gap-2">
      <template v-if="bookId">
        <button type="button" :class="btn" :disabled="busy" @click="scan(bookId, 'saved')">Detect author</button>
        <button type="button" :class="btn" :disabled="busy" @click="scan(bookId, 'webpage')">Check original webpage</button>
      </template>
      <template v-else>
        <button type="button" :class="btn" :disabled="busy" @click="bulk">Detect all missing authors</button>
        <button v-if="busy" type="button" :class="btn" @click="stop">Stop adding scans</button>
      </template>
      <button type="button" :class="btn" :disabled="busy" @click="browse()">{{ open ? 'Refresh suggestions' : 'Review authors' }}</button>
      <button v-if="open" type="button" :class="btn" @click="open = false">Close</button>
    </div>
    <p v-if="!bookId" class="text-muted-foreground">
      Saved copies only, including archived articles. Each scan counts as one AI build. Limits are set in AI spending.
    </p>
    <p v-if="message" role="status">{{ message }}</p>
    <div v-if="open" class="space-y-3">
      <p v-if="!page.items.length">No pending author reviews on this page.</p>
      <article v-for="item in page.items" :key="item.key" class="rounded-xl border bg-card p-4 space-y-2">
        <h3 class="font-semibold">{{ item.title }}</h3>
        <p>{{ statusLabel(item) }}</p>
        <template v-if="item.state !== 'queued'">
          <p class="text-muted-foreground">{{ item.evidence.source === 'saved' ? 'Saved article' : 'Original webpage' }}</p>
          <blockquote v-for="line in item.evidence.excerpts" :key="line" class="border-l-2 pl-3">{{ line }}</blockquote>
          <img v-if="item.evidence.crop" :src="'data:image/jpeg;base64,' + item.evidence.crop" class="max-h-44 max-w-full" alt="Saved byline crop" />
          <p v-if="item.credit">Detected credit: {{ item.credit }}</p>
          <p v-if="item.matches.length">Possible existing profiles: {{ item.matches.map((m) => m.name + ' (#' + m.id + ')').join(', ') }}</p>
          <label class="block"
            >Authors, one per line
            <textarea v-model="draft[item.key]" class="block w-full rounded-lg border bg-background p-2" rows="2"></textarea>
          </label>
          <div class="flex flex-wrap gap-2">
            <button type="button" :class="btn" :disabled="busy || !draft[item.key]?.trim()" @click="review(item, 'approve')">Approve and lock</button>
            <button type="button" :class="btn" :disabled="busy" @click="review(item, 'reject')">Reject</button>
            <button v-if="item.evidence.source === 'saved'" type="button" :class="btn" :disabled="busy" @click="scan(item.bookId, 'webpage')">
              Check original webpage
            </button>
          </div>
        </template>
      </article>
      <div v-if="!bookId" class="flex gap-2">
        <button type="button" :class="btn" :disabled="busy || cursors.length < 2" @click="browse(-1)">Previous reviews</button>
        <button type="button" :class="btn" :disabled="busy || !page.more" @click="browse(1)">Next reviews</button>
      </div>
    </div>
  </section>
</template>
