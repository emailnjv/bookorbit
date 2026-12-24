import type { ZipArchive } from 'archiver';
import type { FastifyReply } from 'fastify';
import { contentDispositionHeader } from './content-disposition.utils';

export const EXPORT_LIMITS = {
  MAX_BOOKS: 250,
  MAX_FILES: 2000,
  MAX_PROJECTED_BYTES: 8 * 1024 * 1024 * 1024,
  MAX_CONCURRENT_PER_USER: 2,
} as const;

export async function writeExportZip(
  reply: FastifyReply,
  archive: ZipArchive,
  files: readonly { absolutePath: string; zipPath: string }[],
  name: string,
) {
  const archiveFailure = new Promise<never>((_, reject) => {
    archive.on('warning', reject);
    archive.on('error', reject);
  });
  reply.raw.setHeader('Content-Type', 'application/zip');
  reply.raw.setHeader('Content-Disposition', contentDispositionHeader('attachment', name, 'books.zip'));
  archive.pipe(reply.raw);
  for (const file of files) {
    archive.file(file.absolutePath, { name: file.zipPath });
  }
  await Promise.race([archive.finalize(), archiveFailure]);
}
