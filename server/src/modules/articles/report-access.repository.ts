import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { RequestUser } from '../../common/types/request-user';
import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { reportLibraries as l, reportEditions as e, books } from '../../db/schema';
@Injectable()
export class ReportAccessRepository {
  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}
  library(userId: number) {
    return this.db.select().from(l).where(eq(l.userId, userId));
  }
  visible(actor: RequestUser, libraryId: number) {
    return and(eq(e.userId, actor.id), eq(books.libraryId, libraryId), ...buildContentFilterClauses(actor.contentFilters, this.db));
  }
}
