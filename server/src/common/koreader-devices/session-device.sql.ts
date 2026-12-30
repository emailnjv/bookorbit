import type { BookReadingSessionDevice } from '@bookorbit/types';
import { sql, type SQL } from 'drizzle-orm';
import { readingSessions as sessions, koreaderPageStats as pages } from '../../db/schema';
import { koreaderSessionDeviceKey } from '../utils/koreader-session-id.utils';
import type { KoreaderDeviceDirectoryService } from './koreader-device-directory.service';

export type SessionDeviceSql = SQL<BookReadingSessionDevice | null>;

export function usableDevice(device?: BookReadingSessionDevice): BookReadingSessionDevice | undefined {
  return device?.name?.trim() || (device?.model?.trim() && device.model.trim().toLowerCase() !== 'android') ? device : undefined;
}

/** Look up a compact directory once per request. A page event join here would multiply session durations. */
export async function sessionDeviceSql(directory: KoreaderDeviceDirectoryService, userId: number): Promise<SessionDeviceSql> {
  const { known, kobo } = await directory.readingDevices(userId);
  const devices = new Map<string, BookReadingSessionDevice>();
  const legacy = new Map<string, string | null>();
  const keyById = new Map<string, string>();
  for (const [id, device] of known) {
    const key = koreaderSessionDeviceKey(id);
    const short = id.slice(0, 8);
    legacy.set(short, legacy.has(short) ? null : key);
    keyById.set(id, key);
    if (usableDevice(device)) devices.set(key, { ...device, deviceId: key });
  }
  for (const [id, device] of kobo) devices.set('kobo:' + id, device);
  if (!devices.size) return sql`null::jsonb`;

  const jsonMap = (values: ReadonlyMap<string, unknown>) => sql`${JSON.stringify(Object.fromEntries(values))}::jsonb`;
  const id = sessions.sessionId;
  const key = sql`split_part(${id}, ':', 2)`;
  const file = sql`split_part(${id}, ':', 3)`;
  const evidence = sql`${pages.userId} = ${userId} and ${pages.bookFileId} =
    case when length(${file}) <= 10 then ${file}::bigint end`;
  const idsByKey = new Map([...keyById].map(([deviceId, key]) => [key, deviceId]));
  // Use the page-stat index for exact keys. An edited session can outlive its original file.
  const currentKey = sql`case when
    exists(select 1 from ${pages} where ${evidence} and ${pages.deviceId} = (${jsonMap(idsByKey)} ->> ${key}))
    or not exists(select 1 from ${pages} where ${evidence})
    then ${key} end`;
  // Legacy prefixes can collide. Only fall back to the owner's directory when the file has no page evidence.
  const candidate = (direction: SQL) => sql`(
    select ${pages.deviceId} from ${pages} where ${evidence} and left(${pages.deviceId}, 8) = ${key}
    order by ${pages.deviceId} ${direction} limit 1
  )`;
  const historicalKey = sql`case
    when not exists(select 1 from ${pages} where ${evidence}) then ${jsonMap(legacy)} ->> ${key}
    else (select ${jsonMap(keyById)} ->> first_id
      from (select ${candidate(sql`asc`)} as first_id, ${candidate(sql`desc`)} as last_id) candidates
      where first_id = last_id)
    end`;
  return sql`(${jsonMap(devices)} -> (case
    when ${sessions.source} = 'kobo' then 'kobo:' || ${sessions.sourceDeviceKey}
    when ${sessions.source} = 'koreader' and ${id} ~ '^kor:v2-[a-f0-9]{32}:[1-9][0-9]*:[0-9]+$' then ${currentKey}
    when ${sessions.source} = 'koreader' and ${id} ~ '^kor:[A-Za-z0-9-]{1,8}:[1-9][0-9]*:[0-9]+$' then ${historicalKey}
  end))`;
}
