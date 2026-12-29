export function vocabularyKey(word: string) {
  return word.trim().normalize('NFC').toLowerCase();
}
