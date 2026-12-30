import type { BookReadingSessionDevice } from '@bookorbit/types'
import { koreaderOptionalDeviceLabel } from './device-label'

export function sessionDeviceLabel(device?: BookReadingSessionDevice | null, unknown = 'Unknown device') {
  const label = koreaderOptionalDeviceLabel(device?.model?.trim(), device?.name)
  return label && (device?.name?.trim() || label.toLowerCase() !== 'android') ? label : unknown
}

export function readerDeviceLabel(reader: string, device: BookReadingSessionDevice | null | undefined, t: (key: string) => string) {
  const name = sessionDeviceLabel(device, t('statistics.myReading.devices.unknown'))
  return reader === name ? reader : reader + ' · ' + name
}

export function deviceHue(device: BookReadingSessionDevice) {
  let hash = 0
  for (const char of device.deviceId) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0
  return (Math.imul(hash, 2654435761) >>> 0) % 360
}

export function deviceColor(device: BookReadingSessionDevice) {
  return `hsl(${deviceHue(device)}, 58%, 48%)`
}
