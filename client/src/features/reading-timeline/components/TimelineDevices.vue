<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ReadingTimelineSession } from '@bookorbit/types'
import { DEVICE_SHORT_LABEL_KEYS } from '@/features/statistics/my-reading/lib/devices'
import { readerDeviceLabel } from '@/features/koreader/lib/session-device'
import { formatList } from '@/i18n/formatters'
import TimelineDeviceDot from './TimelineDeviceDot.vue'

const props = defineProps<{ sessions: ReadingTimelineSession[]; expanded?: boolean }>()
const { t } = useI18n()
const pairs = computed(() => [
  ...new Map(props.sessions.map((part) => [part.device + ':' + (part.deviceInfo?.deviceId ?? 'unknown'), part])).values(),
])
const names = computed(() => formatList(pairs.value.map((part) => readerDeviceLabel(t(DEVICE_SHORT_LABEL_KEYS[part.device]), part.deviceInfo, t))))
const label = computed(() => {
  if (props.expanded || pairs.value.length < 2) return names.value
  const count = t('readingTimeline.row.devices', { count: pairs.value.length })
  const reader = pairs.value[0]!.device
  return pairs.value.every((part) => part.device === reader) ? t(DEVICE_SHORT_LABEL_KEYS[reader]) + ' · ' + count : count
})
</script>

<template>
  <span class="inline-flex min-w-0 items-center gap-1 text-xs" :title="names" :aria-label="names">
    <TimelineDeviceDot v-if="pairs[0]" :device="pairs[0].device" />
    <span class="ms-0.5" :class="expanded ? 'whitespace-normal break-all' : 'truncate'">{{ label }}</span>
  </span>
</template>
