import type { BookReadingSessionDevice } from '@bookorbit/types'
import { koreaderOptionalDeviceLabel } from './device-label'

export function sessionDeviceLabel(device?: BookReadingSessionDevice | null) {
  if (!device) return null
  const label = koreaderOptionalDeviceLabel(device.model?.trim(), device.name)
  if (label && (device.name?.trim() || label.toLowerCase() !== 'android')) return label
  return `${label ?? 'KOReader'} · ${device.deviceId.slice(-6)}`
}

export function deviceHue(device: BookReadingSessionDevice) {
  let hash = 0
  for (const char of device.deviceId) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0
  return (Math.imul(hash, 2654435761) >>> 0) % 360
}

export function deviceColor(device: BookReadingSessionDevice) {
  return `hsl(${deviceHue(device)}, 58%, 48%)`
}
