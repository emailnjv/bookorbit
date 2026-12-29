<script setup lang="ts">
import type { VocabularyOverview } from '@bookorbit/types'
import { dateLabel } from './vocabulary'
defineProps<{ devices: VocabularyOverview['devices'] }>()
const emit = defineEmits<{ drill: [values: Record<string, string>]; purge: [device: VocabularyOverview['devices'][number], context: boolean] }>()
function stale(value: string | null) {
  return !value || Date.now() - Date.parse(value) > 30 * 86400000
}
</script>
<template>
  <details v-if="devices.length" class="space-y-3 rounded-xl border border-border p-4">
    <summary class="cursor-pointer font-semibold">Device imports and privacy</summary>
    <p class="text-xs text-muted-foreground">
      These controls cover all imports from the device, across every filter. Erasing data pauses uploads until you consent again.
    </p>
    <div v-for="d in devices" :key="d.deviceId" class="space-y-1 border-t border-border pt-3">
      <button class="break-all text-primary" @click="emit('drill', { deviceId: d.deviceId })">{{ d.deviceId }}</button>
      <span v-if="d.blocked"> · Paused</span><span v-else-if="stale(d.lastSync)"> · No sync in 30 days</span>
      <p>{{ d.words }} sources · {{ d.context }} passages · Last sync {{ dateLabel(d.lastSync) }}</p>
      <p v-if="d.initialAt" class="text-xs text-muted-foreground">Initial import {{ d.initialCount }} words on {{ dateLabel(d.initialAt) }}</p>
      <div class="flex flex-wrap gap-4 text-destructive">
        <button v-if="d.context" @click="emit('purge', d, true)">Erase passages</button
        ><button v-if="d.words" @click="emit('purge', d, false)">Remove imports</button>
      </div>
    </div>
  </details>
</template>
