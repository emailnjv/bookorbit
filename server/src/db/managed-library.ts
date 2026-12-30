import { sql, type SQLWrapper } from 'drizzle-orm';
import { reportLibraries, wallabagConnections } from './schema';

export function ordinaryLibrary(id: SQLWrapper) {
  return sql`(not exists (select 1 from ${wallabagConnections} where ${wallabagConnections.libraryId} = ${id}) and not exists (select 1 from ${reportLibraries} where ${reportLibraries.libraryId} = ${id}))`;
}
