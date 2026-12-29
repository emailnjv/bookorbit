import {
  type CallHandler,
  type ExecutionContext,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  type NestInterceptor,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { catchError, tap } from 'rxjs';
import type { RequestUser } from '../types/request-user';

@Injectable()
export class VocabularyOperationInterceptor implements NestInterceptor {
  private readonly logger = new Logger(VocabularyOperationInterceptor.name);
  intercept(context: ExecutionContext, next: CallHandler) {
    const http = context.switchToHttp();
    http.getResponse<FastifyReply>().header('Cache-Control', 'private, no-store');
    const { user, method } = http.getRequest<{ user: RequestUser; method: string }>();
    const operation = context.getHandler().name;
    const prefix = `[vocabulary.${operation}]`;
    const start = Date.now();
    const log = method !== 'GET' && !operation.startsWith('vocabulary');
    if (log) this.logger.log(`${prefix} [start] userId=${user.id} method=${method} - vocabulary operation started`);
    return next.handle().pipe(
      tap(() => {
        if (log) this.logger.log(`${prefix} [end] userId=${user.id} durationMs=${Date.now() - start} success=true - vocabulary operation completed`);
      }),
      catchError((err: unknown) => {
        if (err instanceof HttpException) throw err;
        // Driver errors can include bound words, passages and notes.
        const errorClass = err instanceof Error ? err.constructor.name : 'Unknown';
        this.logger.error(
          `${prefix} [fail] userId=${user.id} durationMs=${Date.now() - start} errorClass=${errorClass} error="operation failed" - vocabulary unavailable`,
        );
        throw new InternalServerErrorException('Vocabulary temporarily unavailable');
      }),
    );
  }
}
