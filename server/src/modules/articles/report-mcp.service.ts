import { ForbiddenException, HttpException, Injectable, ValidationPipe } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import type { RequestUser } from '../../common/types/request-user';
import { ArticleImportService } from './article-import.service';
import { ReportDto, seriesPattern, deliveryPattern } from './dto/report.dto';

const inputSchema = z.strictObject({
  title: z.string().max(300),
  source: z.string().max(100),
  format: z.enum(['markdown', 'html']),
  body: z.string().describe('Complete article text, including sources and footnotes. Maximum 512 KiB.'),
  deliveryId: z.string().regex(deliveryPattern).describe('Reuse only when retrying the same delivery.'),
  seriesKey: z.string().regex(seriesPattern).optional(),
  seriesName: z.string().max(160).optional(),
  issueDate: z.string().optional().describe('Original issue date YYYY-MM-DD. Required for series.'),
  sourceUrl: z.string().optional(),
  issueId: z.number().int().positive().optional(),
});
@Injectable()
export class ReportMcpService {
  constructor(private readonly imports: ArticleImportService) {}
  async handle(actor: RequestUser, headers: Record<string, string | undefined>, payload: unknown) {
    if (!actor.articleToken || headers.origin) throw new ForbiddenException('Use a server connector with an import credential');
    const server = new McpServer({ name: 'bookorbit-articles', version: '1.0.0' });
    server.registerTool(
      'import_article',
      {
        description:
          'Save a complete Markdown or HTML report privately to BookOrbit. Use a fresh delivery ID and the same series and date for a correction.',
        inputSchema,
      },
      async (args) => {
        try {
          const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
          const dto: ReportDto = await pipe.transform(args, { type: 'body', metatype: ReportDto });
          const result = await this.imports.submit(actor, dto);
          return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: { ...result } };
        } catch (error) {
          return {
            isError: true,
            content: [{ type: 'text', text: error instanceof HttpException ? error.message : 'Import failed. Retry with the same delivery ID.' }],
          };
        }
      },
    );
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    try {
      await server.connect(transport);
      const selected = new Headers();
      for (const key of ['accept', 'content-type', 'mcp-protocol-version']) if (headers[key]) selected.set(key, headers[key]);
      const request = new Request('https://bookorbit.invalid/api/v1/articles/mcp', {
        method: 'POST',
        headers: selected,
        body: JSON.stringify(payload),
      });
      const response = await transport.handleRequest(request);
      return { status: response.status, body: await response.text(), type: response.headers.get('content-type') ?? 'application/json' };
    } finally {
      await server.close();
    }
  }
}
