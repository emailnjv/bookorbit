import { ForbiddenException, Injectable, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { randomBytes, createHash } from 'node:crypto';
import { Permission } from '@bookorbit/types';
import { ArticleTokenRepository } from './article-token.repository';
import type { RequestUser } from '../../common/types/request-user';
import { UserService } from '../user/user.service';
import type { TokenDto } from './dto/report.dto';

export const has = (actor: RequestUser, permission: Permission) => actor.isSuperuser || actor.permissions.includes(permission);
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
@Injectable()
export class ArticleTokenService {
  constructor(
    private readonly repo: ArticleTokenRepository,
    private readonly users: UserService,
  ) {}
  async authenticate(token: string): Promise<RequestUser> {
    const [key] = await this.repo.find(digest(token));
    if (!key) throw new UnauthorizedException();
    const actor = await this.users.findByIdWithPermissions(key.userId);
    if (!actor?.active || actor.isDefaultPassword) throw new UnauthorizedException();
    if (!has(actor, Permission.ApiKeys) || !has(actor, Permission.ArticleImport) || actor.permissions.includes(Permission.DemoRestricted))
      throw new ForbiddenException();
    return {
      ...actor,
      articleToken: { id: key.id, seriesKey: key.seriesKey, createSeries: key.createSeries && has(actor, Permission.ArticleSeriesCreate) },
    };
  }
  list(userId: number) {
    return this.repo.list(userId);
  }
  async create(actor: RequestUser, dto: TokenDto) {
    if (dto.createSeries && (!has(actor, Permission.ArticleSeriesCreate) || dto.seriesKey)) throw new ForbiddenException();
    if (dto.seriesKey && !(await this.repo.series(actor.id, dto.seriesKey)).length) throw new BadRequestException('Select an existing series');
    if ((await this.list(actor.id)).length >= 100) throw new BadRequestException('Revoke an unused connector first');
    const token = 'bo_report_' + randomBytes(32).toString('base64url');
    const [item] = await this.repo.insert({
      userId: actor.id,
      name: dto.name.trim(),
      seriesKey: dto.seriesKey,
      createSeries: dto.createSeries,
      expiresAt: new Date(Date.now() + dto.days * 86400000),
      digest: digest(token),
    });
    return { ...item, token };
  }
  revoke(userId: number, id: number) {
    return this.repo.revoke(userId, id);
  }
}
