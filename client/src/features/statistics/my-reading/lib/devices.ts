import { deviceHue, sessionDeviceLabel, readerDeviceLabel } from '@/features/koreader/lib/session-device'
import type { BookReadingSessionDevice, ReadingCalendarPart, ReadingStatsDevice } from '@bookorbit/types'

/**
 * Each device keeps one colour everywhere on the tab: the accent turned by a fixed amount. Sessions
 * added by hand and sessions with no recorded device have no device, so they stay neutral grey.
 */
export const DEVICE_HUES: Record<ReadingStatsDevice, number | null> = {
  kobo: 60,
  koreader: 165,
  web: 215,
  ios: 265,
  android: 315,
  watchos: 100,
  manual: null,
  unknown: null,
}

export const DEVICE_LABEL_KEYS: Record<ReadingStatsDevice, string> = {
  kobo: 'statistics.myReading.devices.kobo',
  koreader: 'statistics.myReading.devices.koreader',
  web: 'statistics.myReading.devices.web',
  ios: 'statistics.myReading.devices.ios',
  android: 'statistics.myReading.devices.android',
  watchos: 'statistics.myReading.devices.watchos',
  manual: 'statistics.myReading.devices.manual',
  unknown: 'statistics.myReading.devices.unknownReader',
}

/** Shorter names for the day drawer's session lines. */
export const DEVICE_SHORT_LABEL_KEYS: Record<ReadingStatsDevice, string> = {
  ...DEVICE_LABEL_KEYS,
  ios: 'statistics.myReading.devices.iosShort',
  manual: 'statistics.myReading.devices.manualShort',
}

export function isKnownDevice(value: string): value is ReadingStatsDevice {
  return Object.hasOwn(DEVICE_HUES, value)
}

type DeviceEntry = Pick<ReadingCalendarPart, 'device' | 'deviceInfo'>

export function deviceKey(entry: DeviceEntry): string {
  if (entry.deviceInfo) return entry.device + ':' + entry.deviceInfo.deviceId
  return isKnownDevice(entry.device) ? entry.device : 'unknown'
}

export function deviceDirectory(entries: DeviceEntry[] = []) {
  const devices = new Map<string, BookReadingSessionDevice>()
  for (const entry of entries) if (entry.deviceInfo) devices.set(deviceKey(entry), entry.deviceInfo)
  return {
    label(key: string, t: (key: string) => string, short = false) {
      const keys = short ? DEVICE_SHORT_LABEL_KEYS : DEVICE_LABEL_KEYS
      const reader = key.split(':')[0]!
      return readerDeviceLabel(t(keys[isKnownDevice(reader) ? reader : 'unknown']), devices.get(key), t)
    },
    name(key: string, t: (key: string) => string) {
      return sessionDeviceLabel(devices.get(key), t('statistics.myReading.devices.unknown'))
    },
    reader(key: string, t: (key: string) => string) {
      const reader = key.split(':')[0]!
      return t(DEVICE_LABEL_KEYS[isKnownDevice(reader) ? reader : 'unknown'])
    },
    hue(key: string) {
      const device = devices.get(key)
      return device ? deviceHue(device) : isKnownDevice(key) ? DEVICE_HUES[key] : null
    },
  }
}
