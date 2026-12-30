import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, gt, desc } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { reportTokens as t, reportSeries as s } from '../../db/schema';
const info = { id: t.id, name: t.name, seriesKey: t.seriesKey, createSeries: t.createSeries, expiresAt: t.expiresAt };

@Injectable()
export class ArticleTokenRepository {
  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}
  find(hash: string) {
    return this.db
      .select({ ...info, userId: t.userId })
      .from(t)
      .where(and(eq(t.digest, hash), gt(t.expiresAt, new Date())));
  }
  series(userId: number, key: string) {
    return this.db
      .select({ key: s.key })
      .from(s)
      .where(and(eq(s.userId, userId), eq(s.key, key)));
  }
  insert(row: typeof t.$inferInsert) {
    return this.db.insert(t).values(row).returning(info);
  }
  list(userId: number) {
    return this.db.select(info).from(t).where(eq(t.userId, userId)).orderBy(desc(t.id)).limit(100);
  }
  async revoke(userId: number, id: number) {
    const [row] = await this.db
      .delete(t)
      .where(and(eq(t.userId, userId), eq(t.id, id)))
      .returning({ id: t.id });
    if (!row) throw new NotFoundException();
  }
}
