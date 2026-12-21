import { sql, type SQLWrapper } from 'drizzle-orm';
import { wallabagConnections } from './schema';

export function ordinaryLibrary(id: SQLWrapper) {
  return sql`not exists (select 1 from ${wallabagConnections} where ${wallabagConnections.libraryId} = ${id})`;
}
