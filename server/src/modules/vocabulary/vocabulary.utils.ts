import { ForbiddenException } from '@nestjs/common';
import { Permission } from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
export function requireVocabularySync(user: RequestUser) {
  if (user.permissions.includes(Permission.DemoRestricted)) throw new ForbiddenException('Demo account');
  if (!user.isSuperuser && (!user.permissions.includes(Permission.Vocabulary) || !user.permissions.includes(Permission.KoreaderSync)))
    throw new ForbiddenException('Vocabulary sync is disabled');
}
export function vocabularyKey(word: string) {
  return word.trim().normalize('NFC').toLowerCase();
}
