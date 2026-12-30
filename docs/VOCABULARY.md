# Vocabulary Builder

BookOrbit collects words from KOReader and the web reader. Reviews, flashcards, scheduling and spaced repetition belong to PACER. The KOReader plugin reads its vocabulary database without changing it. The optional BookOrbit Literature plugin can copy words into Obsidian.

## Set up

1. Back up PostgreSQL. Apply the generated migrations with `cd server && pnpm db:migrate`. The server must advertise `vocabularySyncV1` before a plugin uploads anything.
2. Grant **Vocabulary** to the reader. Device imports also require **KOReader sync** and an enabled KOReader account. Web access is interactive only. Demo accounts cannot use vocabulary.
3. In KOReader, open **Tools → BookOrbit → Vocabulary**. Check **On this reader** and choose whether to include selected text and passages or a snapshot of the device counter. Both options start off. The database may include words from other people using the reader and titles outside BookOrbit.
4. Choose **Sync vocabulary** and confirm the first import on each reader. Each server, username and device has its own consent and checkpoint. To sync automatically after a successful import, enable both **Settings → Sync → Auto-sync** and **Vocabulary → Auto-sync**. Automatic scans run on eligible Home, close and reconnect events with a 30-minute cooldown.
5. Open **Reading → Vocabulary** on the web. Select an entry to edit it, look up a meaning, confirm a book, reject suggestions or link a source to another entry. The web reader also offers **Save to Vocabulary** in its dictionary.

### Sync now

In plugin 2.7.7, a successful **Sync now** from the BookOrbit library offers to include vocabulary when the reader has saved words. Check the account and word count. Choose **Include words** to import immediately and include changes in future manual library syncs. The library finishes first. Wait for **Vocabulary synced** before checking the web app.

Canceling keeps vocabulary out of library syncs on that reader. You can change the choice under **Settings → Sync → Vocabulary → Include in Sync now**. Changing any device sharing option turns off both scheduled imports and **Include in Sync now** until you opt in again. Syncing a single book never uploads the reader's whole word list.

On plugins 2.7.4 and 2.7.5, use **Tools → BookOrbit → Vocabulary → Sync vocabulary** for manual imports. A successful library sync on these versions says nothing about vocabulary.

## Vocabulary settings

Apply migrations through `0197_vocabulary_processing`. With plugin 2.7.7, open **Settings → Vocabulary** in the web app or use the gear beside **Vocabulary**. The sidebar badge counts accessible, active entries for the signed-in reader across all devices and filters. Multiple meanings count once. Separate entries count separately until you link their sources.

- **KOReader sharing limits** control book titles, lookup dates, passages and review counters. A reader checks the current limits before starting or resuming an upload when the server advertises `vocabularyPolicyV1`. Each device can omit additional fields. Expanding sharing requires renewed device consent. Older plugins may need an update when an account restricts fields. Disabling an upload field leaves earlier imports in place.
- **Imports and updates** keep an explicitly entered language. For an unassigned word, a confirmed book language takes priority over your default. KOReader sends a title, so confirm the book on the word or preview **Confirm unique title matches** in the collection. With no language available, dictionary lookup waits. Automatic updates keep personal edits. Choose **Review changes first** or **Fill missing values only** for more control.
- **Dictionaries** starts with local sources. Use the catalog in account vocabulary settings to install a personal copy. Administrators with Vocabulary and app settings access can install a common copy under **Shared dictionaries**. Readers can disable or reorder shared dictionaries for their account.
- **Install from a URL, ZIP or StarDict files** accepts one StarDict ZIP, a permanent public HTTPS ZIP link, or matching UTF-8 `.ifo`, `.idx` or `.idx.gz`, and `.dict` or `.dict.dz` files. Include `.syn` when present. Choose the language for custom installs. The catalog selects it for you. The [reader.dict English StarDict edition](https://www.reader-dict.com/download/en) includes etymologies. Choose the smaller edition to omit them. The catalog downloads directly from reader.dict, based on Wiktionary data.
- The server stores the source URL for catalog and URL downloads. Use public links without secrets. It checks for changed ETag or Last-Modified headers daily. Choose **Install update** to build the replacement in the background. The current copy stays available until the replacement is ready. Manually uploaded files have no update URL. Leave enough free space for the download, expanded files, index and previous edition during an update.
- Watch download and indexing progress in the dictionary list. Failed imports show an error there. Remove the failed entry and retry with a corrected archive. Each upload or ZIP can be up to 256 MiB. Limits include 128 MiB for the expanded index, 768 MiB for expanded data, 96 MiB for aliases, 1 MiB per entry and up to 4 million headwords plus 4 million aliases. New installs store an on-disk SQLite index and original text under the app data directory in `vocabulary`. Back up this directory and PostgreSQL together. Existing PostgreSQL indexes continue to work.
- Online dictionaries start disabled. Enable Free Dictionary API for English or Wiktionary for the requested language. Only the word goes to these services. By default the server combines local results and uses enabled online sources if local dictionaries have no match. **Look up meanings** lets you inspect suggestions before adding any. Choose a primary meaning for widgets, compact views and older clients. JSON and Markdown exports include additional meanings and their sources.
- **Context-aware meanings** uses the fast model under the server's Vocabulary AI switch. A reader must also allow passage use for AI. This is separate from device sharing. If AI cannot select a meaning, the default keeps all results and selects the first. The monthly limit uses dollars for priced models and requests otherwise. A lower administrator limit still applies. The reset follows server time.
- **Processing** shows queued, failed, completed and pending work. The import receipt confirms storage of the words. Definitions can arrive later. Existing imports are opt-in. To process only selected or filtered words, choose **Organize or export → Fill missing details** with language, definitions or both. Earlier blank fields lack edit history. Review the preview counts before starting. Progress and retry state survive server restarts. Canceling stops pending work and leaves completed results in place.
- **Review duplicates** keeps both device sources for comparison. Select a word and choose **Link to another entry** or **Keep separate**. Automatic linking requires a single compatible target, reliable language and corroborating primary meanings. A shared spelling or a dictionary's first result alone cannot trigger linking.

### Dictionary availability

When one dictionary is unavailable, BookOrbit still uses definitions from other enabled sources. A notice in Vocabulary identifies the affected source. When a provider blocks requests or limits the request rate, the collection and processing views show when another online request can be made. The delay is shared across lookups on that server process. A normal dictionary miss is different from a failed request. A lookup with usable meanings succeeds even if a second dictionary fails.

The server can optionally use a read-only copy of [Free Dictionary API entries collected by MattDodsonEnglish](https://github.com/MattDodsonEnglish/english-dictionary/releases/tag/v1.0.0) during an outage. The copy only serves readers who enabled Free Dictionary API. It is a fixed snapshot with limited coverage, and may differ from the live service. BookOrbit attributes its extracted definitions to Wiktionary contributors under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) and records the source page. A 403 pauses online requests for 30 minutes. Rate limits and upstream server errors pause requests for at least one minute. The next eligible lookup after the pause tries the hosted service again.

To build the optional index, use Python 3.9 or later in a virtual environment on a separate build machine. The converter checks the source checksum and retains entries with matching source URLs and license metadata.

```sh
python3 -m pip install duckdb==1.4.4
gh release download v1.0.0 -R MattDodsonEnglish/english-dictionary -p entries.parquet
python3 scripts/vocabulary/build-free-dictionary.py entries.parquet free-dictionary-v1.sqlite
```

Copy the completed file to `vocabulary/free-dictionary-v1.sqlite` inside the application's data directory. Give the app read access and keep the file outside the book library. The service opens it only for a fallback lookup. Removing this optional file restores online-only behavior.

## KOReader Home widgets

In BookOrbit plugin 2.7.5, hold a widget and choose **Add widget → Vocabulary**. Choose the size, data and layout for that copy. You can have several copies with different settings. Use **Edit** to change them. The first time you resize a widget, choose a layout if there is more than one. Switching back restores your choice for that size. Finish with **Done**.

Small occupies one cell. Medium is two cells wide. Large uses two rows of two cells. Extra large takes two full rows. The picker offers only sizes that fit. On two-column pages Large already fills the width, so Extra large is omitted.

| Widget                 | Sizes       | Choices                                                                                                                                                                                      |
| ---------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vocabulary growth      | S, M, L, XL | Saved words this week, month, last 12 weeks or year. Compare with the previous period or show bars or a calendar.                                                                            |
| Current book words     | S, M, L, XL | Follow the first Continue reading book, fall back to the last title in KOReader statistics or pin an exact title. Show a count, latest word, passage or list.                                |
| Vocabulary by book     | M, L, XL    | Rank up to eight titles by total words, most recent addition, this month, words per reading hour or words per 100 distinct pages. Rates require a unique title match in KOReader statistics. |
| Vocabulary inbox       | S, M, L, XL | Missing definitions, unmatched books, unknown languages or possible duplicates. A word in several groups counts once in the overall total.                                                   |
| Favorite words         | S, M, L, XL | Choose starred words or filter by tag, language code, book title or author. Show a count, a list or a word with its saved definition and optional notes.                                     |
| Vocabulary milestones  | S, M, L     | Follow the next milestone or set a target for words, distinct titles, words with context, saved definitions or a language. Show progress or the number remaining.                            |
| Vocabulary by language | M, L, XL    | See totals, definition coverage or additions this month for the eight largest language groups. Pin a language code to see its summary or word list.                                          |
| In context             | M, L, XL    | Show a saved passage, its source or a BookOrbit definition. Tap a source to open the linked book details or search by title.                                                                 |
| This week in words     | S, M, L, XL | See words, books, reading minutes and the top title for this week, the last seven days or this month.                                                                                        |

The original **Vocabulary** and **Word of the day** widgets are in the same category. Tap a word for KOReader's dictionary. Tap a chart bar, book, language or issue to browse matching words. Lists page six words at a time. **Favorite words** and **In context** can rotate daily, shuffle when Home opens or show the most recent entries. **Next** cycles through the displayed page.

### Data and offline use

Growth, current book, book rankings and weekly summaries use local data. Weeks begin on Monday in the device timezone. Local counts use KOReader's save time. The local passage and milestone options work without uploading your vocabulary. Reading time and rates depend on KOReader statistics.

Inbox, favorites, language groups, saved definitions and BookOrbit passages require the server capability `vocabularyWidgetsV1`, enabled vocabulary tools and the Vocabulary and KOReader sync permissions. Account counts use active, accessible entries and the date BookOrbit first saw them. Adding a widget does not enable vocabulary sync.

Home requests only the configured groups and lists. It saves the latest results for that account in the dashboard cache, including notes and passages if requested. Treat this cache as private. **Cached** marks offline or stale results. Additional pages require a connection. Changing account clears the dashboard cache, and access denial clears its vocabulary data. Edit a saved account-specific filter before using it with another login.

## Sync and recovery

The plugin opens `settings/vocabulary_builder.sqlite3` read-only. It joins the title table when available and also supports the older `book_title` field. KOReader reports save time in seconds. BookOrbit separately records its first observation. The optional counter is a snapshot per device. A reset can lower it. It is never used to calculate reviews.

The plugin reads up to 100 rows per page and sends up to 256 KiB per request. Its own `bookorbit-vocabulary-*.sqlite3` file stores fingerprints and one pending batch. Treat this file as private. The next sync replays any pending batch before continuing. A changed database or superseded generation requires a fresh comparison. Retry after a lock clears or an interrupted connection returns. After restoring a server backup, choose **Resend all words**.

An identical scan sends no word payloads. Only two clean scans can mark a word missing. A large drop or empty list needs confirmation. A missing database or unfinished scan cannot remove a word. Reappearance restores the original source link. Editing a definition, archiving a word or linking a second source preserves its identity. Linking the last source away archives the original entry and retains its notes.

Turning off passage uploads stops future transfers. To erase existing data, use **Device imports and privacy** on the web. Erasing passages clears the selected text and both context fields. Removing an import also removes that device's sources and unedited orphan words. Entries with other sources or personal edits are kept. Either operation revokes the current run and invalidates exports. Reauthorize manually on the device before sending more data.

## Statistics, organization and export

Set `VOCABULARY_TOOLS_ENABLED=false` on the server and restart it to disable the overview, account widgets, bulk changes and exports while keeping collection and privacy controls available. The default is enabled.

The overview counts active entries unless the archive filter is selected. Growth uses the first BookOrbit observation in the browser's timezone. A word can appear under more than one tag, device or title. The initial import is labelled separately. The dictionary sends the requested term to Free Dictionary or Wiktionary only on demand. Chosen senses retain their attribution and licence. See [Free Dictionary response metadata](https://api.dictionaryapi.dev/api/v2/entries/en/example) and [Wiktionary reuse terms](https://en.wiktionary.org/wiki/Wiktionary:Copyrights).

Preview a filtered selection or choose up to 200 specific entries. A preview freezes IDs and revisions for 30 minutes. Bulk operations skip changed revisions. Canceling stops future batches. An export fails closed if a revision or library permission changes. The private file expires with the selection and can be removed earlier. Deployments with several server replicas need to keep export creation and download on the same instance.

- JSON schema version 1 includes the account, scope, field policy, generation time, stable entry IDs, revisions and all source associations. BookOrbit links are relative to the instance. Use instance, account and entry ID as the external key. Only apply a newer revision. Absence from a filtered file never implies deletion.
- Notes and passages are opt-in. In JSON an omitted private field was redacted. A null source value is unknown unless `contextCleared` is true. A cleared definition is an empty string.
- CSV and TSV have one row per word, with the first source and a source count. Markdown includes links and readable passages.

See [the replay fixture](../server/src/modules/vocabulary/vocabulary-export.test.ts) and [KOReader's source schema](https://github.com/koreader/koreader/blob/master/plugins/vocabbuilder.koplugin/db.lua).

## Read vocabulary from Obsidian

1. Back up PostgreSQL and apply migrations through `0194_vocabulary_sync_removals` before starting the upgraded server. The new table records only the account, entry ID, revision and time of a confirmed removal. Earlier deletions cannot be reconstructed.
2. Use a read-only key with the **Vocabulary** grant and the required library access. The account also needs **Vocabulary**. The interactive vocabulary editor and export actions still require an interactive login. Demo accounts cannot use these read routes.
3. In BookOrbit Literature, confirm the account and destinations, then choose **Sync vocabulary now**. Check the word count and private fields in the preview. The plugin requests notes and passages by default. Either can be switched off before confirming. Copies in a synced vault may reach other devices.
4. For offline use or an older server, export JSON version 1 and use **Import vocabulary JSON**. Confirm that the export came from the connected server. A matching account ID alone cannot establish which server created a file.

`GET /api/v1/vocabulary/sync/entries` returns pages of up to 100 entries ordered by ID. Follow `nextCursor` until it is null. Use `summary=true` to compare revisions and source metadata, then request changed entries by ID. The API omits notes and passage text unless requested on a detail page. If a source refers to an inaccessible book, the entry stays hidden even when a filter selects a different source.

`GET /api/v1/vocabulary/sync/status` accepts a comma-separated list of previously imported IDs. Only an explicit `removed` result confirms deletion. An unavailable entry, changed permissions, a filtered page or an incomplete export leaves the local note in place. Archived and removed words remain available through their own views in `_Vocabulary.base`.

## Verification

Run `pnpm exec vitest run src/modules/vocabulary src/modules/koreader` from `server`. Supply `VOCABULARY_TEST_URL` and `VOCABULARY_SCALE_URL` pointing to a fully migrated disposable PostgreSQL database to include integration and 50,000-word tests. From `client`, run `pnpm exec vitest run src/features/vocabulary`. From the repository root run `luajit koreader-plugin/spec/bookorbit_vocabulary_test.lua` and `luajit koreader-plugin/spec/bookorbit_vocabulary_widgets_test.lua` with the SQLite shared library available.

Before rollout, pilot with a test account and a copy of a reader's database. Check the device's SQLite columns and timestamp units, sleep and reconnect, an interrupted transfer, repeated imports, and dictionary taps in portrait and landscape. Confirm the running server advertises the plugin version and the correct ZIP.
