<script setup lang="ts">
import { deviceColor, sessionDeviceLabel } from '@/features/koreader/lib/session-device'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { MonitorSmartphone } from '@lucide/vue'
import type { BookReadingSessionStats, ReadingSessionSourceBucket } from '@bookorbit/types'
import { READING_SESSION_SOURCE_BUCKET_LABELS } from '@bookorbit/types'

const props = withDefaults(
  defineProps<{
    stats: BookReadingSessionStats | null
    /** `panel` is the standalone card row; `stacked` is the narrow column form. */
    variant?: 'panel' | 'stacked'
  }>(),
  { variant: 'panel' },
)

const { t } = useI18n()

const BUCKET_TOKEN: Record<ReadingSessionSourceBucket, string> = {
  bookorbit: '--pill-web',
  ios: '--pill-ios',
  watchos: '--pill-watchos',
  android: '--pill-android',
  koreader: '--pill-koreader',
  kobo: '--pill-kobo',
}

function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (hours > 0) return t('book.detail.readingLog.vitals.durationHm', { hours, minutes })
  if (minutes > 0) return t('book.detail.readingLog.vitals.durationM', { minutes })
  return t('book.detail.readingLog.vitals.durationS', { seconds: total })
}

const totalSeconds = computed(() => (props.stats?.byDevice ?? props.stats?.bySource ?? []).reduce((sum, slice) => sum + slice.totalSeconds, 0))

const segments = computed(() => {
  const total = totalSeconds.value
  return (props.stats?.byDevice ?? props.stats?.bySource ?? []).map((slice) => ({
    reader: slice.bucket,
    bucket: slice.device ? `device:${slice.device.deviceId}` : slice.bucket,
    label: sessionDeviceLabel(slice.device, t('statistics.myReading.devices.unknown')),
    color: slice.device ? deviceColor(slice.device) : `var(${BUCKET_TOKEN[slice.bucket]})`,
    seconds: slice.totalSeconds,
    widthPercent: total > 0 ? (slice.totalSeconds / total) * 100 : 0,
    percent: total > 0 ? Math.round((slice.totalSeconds / total) * 100) : 0,
  }))
})

const groups = computed(() =>
  (props.stats?.bySource ?? []).map((source) => ({
    ...source,
    label: READING_SESSION_SOURCE_BUCKET_LABELS[source.bucket],
    rows: segments.value.filter((row) => row.reader === source.bucket),
  })),
)
const shouldShow = computed(() => segments.value.length >= 2 && totalSeconds.value > 0)
</script>

<template>
  <component
    :is="variant === 'panel' ? 'section' : 'div'"
    v-if="shouldShow"
    :class="variant === 'panel' ? 'rounded-xl border border-border bg-card p-4 shadow-[var(--elevation-xs)]' : 'min-w-0'"
  >
    <p v-if="variant === 'panel'" class="mb-2 flex items-center gap-1.5 text-sm font-medium text-foreground">
      <MonitorSmartphone class="size-4 text-muted-foreground" />{{ t('book.detail.readingLog.sourceSplit.title') }}
    </p>
    <div class="flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
      <span
        v-for="segment in segments"
        :key="segment.bucket"
        class="h-full"
        :style="{ width: segment.widthPercent + '%', backgroundColor: segment.color }"
      />
    </div>
    <ul class="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-xs">
      <li v-for="group in groups" :key="group.bucket" class="min-w-0">
        <b>{{ group.label }}</b> <span class="tabular-nums">{{ formatDuration(group.totalSeconds) }}</span>
        <ul class="mt-1 space-y-1 border-s border-border ps-2">
          <li v-for="row in group.rows" :key="row.bucket" class="flex items-center gap-1 text-[11px]">
            <span class="size-1.5 shrink-0 rounded-full" :style="{ backgroundColor: row.color }" />
            <span class="min-w-0 break-all">{{ row.label }}</span>
            <span class="shrink-0 tabular-nums text-muted-foreground">{{ row.percent }}% · {{ formatDuration(row.seconds) }}</span>
          </li>
        </ul>
      </li>
    </ul>
  </component>
</template>
