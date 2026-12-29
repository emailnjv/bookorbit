# Vocabulary Builder

BookOrbit collects words from KOReader and the web reader. Reviews, flashcards, scheduling and spaced repetition belong to PACER. This integration never changes KOReader's database or writes to Obsidian.

## Set up

1. Back up PostgreSQL. Apply the generated migrations with `cd server && pnpm db:migrate`. The server must advertise `vocabularySyncV1` before a plugin uploads anything.
2. Grant **Vocabulary** to the reader. Device imports also require **KOReader sync** and an enabled KOReader account. Web access is interactive only. Demo accounts cannot use vocabulary.
3. In KOReader, open **Tools → BookOrbit → Vocabulary**. Check the destination and choose whether to include selected text and passages or a snapshot of the device counter. Both options start off. The database may include words from other people using the reader and titles outside BookOrbit.
4. Choose **Sync vocabulary** and confirm the first import. Each server, username and device has its own consent and checkpoint. After a successful import, optionally enable automatic vocabulary sync and the plugin's general auto-sync. Automatic scans run on eligible Home, close and reconnect events with a 30-minute cooldown.
5. Open **Reading → Vocabulary** on the web. Select an entry to edit it, look up a meaning, confirm a book, reject suggestions or link a source to another entry. The web reader also offers **Save to Vocabulary** in its dictionary. Add the offline widget through **Customize → Add widget → Reading → Vocabulary**.

## Sync and recovery

The plugin opens `settings/vocabulary_builder.sqlite3` read-only. It joins the title table when available and also supports the older `book_title` field. KOReader reports save time in seconds. BookOrbit separately records its first observation. The optional counter is a snapshot per device. A reset can lower it. It is never used to calculate reviews.

The plugin reads up to 100 rows per page and sends up to 256 KiB per request. Its own `bookorbit-vocabulary-*.sqlite3` file stores fingerprints and one pending batch. Treat this file as private. The next sync replays any pending batch before continuing. A changed database or superseded generation requires a fresh comparison. Retry after a lock clears or an interrupted connection returns. After restoring a server backup, choose **Resend all words**.

An identical scan sends no word payloads. Only two clean scans can mark a word missing. A large drop or empty list needs confirmation. A missing database or unfinished scan cannot remove a word. Reappearance restores the original source link. Editing a definition, archiving a word or linking a second source preserves its identity. Linking the last source away archives the original entry and retains its notes.

Turning off passage uploads stops future transfers. To erase existing data, use **Device imports and privacy** on the web. Erasing passages clears the selected text and both context fields. Removing an import also removes that device's sources and unedited orphan words. Entries with other sources or personal edits are kept. Either operation revokes the current run and invalidates exports. Reauthorize manually on the device before sending more data.

## Statistics, organization and export

Set `VOCABULARY_TOOLS_ENABLED=false` on the server and restart it to disable the overview, bulk changes and exports while keeping collection and privacy controls available. The default is enabled.

The overview counts active entries unless the archive filter is selected. Growth uses the first BookOrbit observation in the browser's timezone. A word can appear under more than one tag, device or title. The initial import is labelled separately. The dictionary sends the requested term to Free Dictionary or Wiktionary only on demand. Chosen senses retain their attribution and licence. See [Free Dictionary response metadata](https://api.dictionaryapi.dev/api/v2/entries/en/example) and [Wiktionary reuse terms](https://en.wiktionary.org/wiki/Wiktionary:Copyrights).

Preview a filtered selection or choose up to 200 specific entries. A preview freezes IDs and revisions for 30 minutes. Bulk operations skip changed revisions. Canceling stops future batches. An export fails closed if a revision or library permission changes. The private file expires with the selection and can be removed earlier. Deployments with several server replicas need to keep export creation and download on the same instance.

- JSON schema version 1 includes the account, scope, field policy, generation time, stable entry IDs, revisions and all source associations. BookOrbit links are relative to the instance. Use instance, account and entry ID as the external key. Only apply a newer revision. Absence from a filtered file never implies deletion.
- Notes and passages are opt-in. In JSON an omitted private field was redacted. A null source value is unknown unless `contextCleared` is true. A cleared definition is an empty string.
- CSV and TSV have one row per word, with the first source and a source count. Markdown includes links and readable passages.

See [the replay fixture](../server/src/modules/vocabulary/vocabulary-export.test.ts) and [KOReader's source schema](https://github.com/koreader/koreader/blob/master/plugins/vocabbuilder.koplugin/db.lua). A future Obsidian integration will need its own explicit API grant.

## Verification

Run `pnpm exec vitest run src/modules/vocabulary src/modules/koreader` from `server`. Supply `VOCABULARY_TEST_URL` and `VOCABULARY_SCALE_URL` pointing to a fully migrated disposable PostgreSQL database to include integration and 50,000-word tests. From `client`, run `pnpm exec vitest run src/features/vocabulary`. From the repository root run `luajit koreader-plugin/spec/bookorbit_vocabulary_test.lua` with the SQLite shared library available.

Before rollout, pilot with a test account and a copy of a reader's database. Check the device's SQLite columns and timestamp units, sleep and reconnect, an interrupted transfer, repeated imports, and dictionary taps in portrait and landscape. Confirm the running server advertises the plugin version and the correct ZIP.
