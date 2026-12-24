# Wallabag articles

## Set up the integration

1. Set `WALLABAG_ENCRYPTION_KEY` in the server environment or in `.env` beside `docker-compose.yml`. For a new installation, run `openssl rand -hex 32` once and paste the 64 hexadecimal characters as the value. Back up the key and reuse it on upgrades. Changing it requires users to reconnect.
2. For a Wallabag server on a private network, set `WALLABAG_PRIVATE_URL` to the exact HTTPS base URL, including the port and any path prefix. Use a certificate trusted by the BookOrbit server. Redirects are disabled. External article images cannot use this exception.
3. Apply the database migrations and restart the server. Grant the **Wallabag sync** permission to each participating user. Kobo requires its own sync permission and a paired device.
4. Create an API client in Wallabag. Open **Settings > Wallabag** in BookOrbit and enter the base URL, client ID, client secret, username and password. BookOrbit uses the password to obtain tokens and stores encrypted credentials for refresh. Reconnect with the same account if authorization expires.

### Apply Docker Compose settings

The `app` service reads both settings. Leave `WALLABAG_PRIVATE_URL` empty for a public Wallabag instance. If you host Wallabag privately at `https://reader.example.org:8443/wallabag`, use that same URL in both `WALLABAG_PRIVATE_URL` and **Settings > Wallabag**.

After editing `.env`, run `docker compose config --quiet` to check the Compose file without printing secrets. Run `docker compose up -d app` to apply the new environment. Check the last sync and preparation counts in **Articles**.

Metadata, covers and EPUB preparation run automatically. No additional environment variable enables backfill. For optional [AI author detection](AI_PROVIDERS.md#article-author-detection), configure a vision model and budget separately. Set a distinct `AI_ENCRYPTION_KEY` if the provider requires stored credentials.

## Read and manage articles

Save links in Wallabag. BookOrbit imports all entries in batches and writes EPUBs under `APP_DATA_PATH/wallabag`. Allow space for the entire archive. Conversion embeds up to 24 reachable JPEG, PNG or GIF images per article within a 12 MiB budget. Unavailable images fall back to their alternative text.

Open **Articles** to see your saved articles. The Wallabag strip shows the last sync, preparation issues and pending reviews. **Sync now** starts a background sync. Scheduled sync runs every 15 minutes. The two apps merge independent edits and favor Wallabag on conflicts. Permanent deletion starts in Wallabag. BookOrbit checks for missing entries during a daily full sync and confirms each deletion separately.

Only unread articles are eligible for Kobo. Reading progress uses the existing EPUB reader and Kobo bookmark conversion. Finish an article to archive it. Sync the device again to remove it. Marking it unread makes it eligible again. Wallabag receives the archive state only. Reading time counts toward activity and streaks. Article completions do not advance book goals.

## Check a deployment

Save one unread entry and archive another. Confirm both open in Articles and only the unread one downloads to Kobo. Read partway through the article and sync. Check the passage in the web reader, then reverse the direction. Finish the article, sync both services and verify archive status and device removal. Check that the book goal is unchanged. Repeat after changing the source article to check bookmark behavior.

## Rehearse on a disposable database

Use an empty PostgreSQL database with the project's extensions and all migrations applied. Run the following from the server directory after setting `ARTICLE_TEST_DATABASE_URL` to that database in the current shell. Never point this test at a shared instance. It creates synthetic users, writes files in a temporary folder and runs the preparation worker against the database.

```sh
pnpm exec vitest run src/modules/wallabag/article-worker.test.ts
```

Check that the test ran instead of being skipped. It simulates an interruption after staging, removes a test copy to exercise missing-file recovery and checks both an archived favorite and an unread article. It also checks a restricted key, an author suggestion from a mock provider, manual approval, publisher rules, a private collection and pagination. The interruption produces one expected worker warning. Run the rest of the suite without the test URL.

Verify the live integration separately using **Diagnose article access**. A working account can still have a key without the Wallabag grant. When the current server cannot change the grants on an existing key, create a replacement read-only key with the same intended library scope and Wallabag sync. Verify access with the new key before retiring any existing credential.

## Upgrade an existing library

1. Take a consistent backup of PostgreSQL, the application data directory including covers and article EPUBs, and the server configuration. Keep the encryption key. Test the restore in isolation. Keep the existing Wallabag connection.
2. Run the usual migration job before starting the new server and client. Migration 0187 adds source fields. Migration 0188 places every existing entry in the preparation queue, including archived and unchanged articles. Migration 0189 adds file and position history. Existing book IDs, file IDs and reading records stay in place.
3. Check the **Articles** page. A worker polls every five seconds, claims one item at a time and works in bounded batches. It can refresh missing saved HTML from Wallabag. This pass does not send edits to Wallabag or advance its regular sync cursor. The separate 15-minute sync still exchanges favorites, tags and archive state.
4. Compare an archived favorite, an unread article, a highlighted article and a partially read article with their backups. Verify publisher links, author links, collection membership, the cover, the reading position and each quote. Test downloads as both the owner and a limited reader. Only unread entries should appear on Kobo.
5. Monitor preparation counts. Use the job filter to see failures or reviews. Pause stops new preparation claims. Failed attempts retry with increasing delays up to four attempts. Retry failed entries after fixing connection or storage problems. A missing remote entry cannot be reconstructed from nothing. A review or failed job still needs attention.

The importer saves the article before generating a file. BookOrbit converts saved HTML into EPUB on the server. An eligible saved image becomes the cover, with a title cover as fallback. A valid active file with the same source, metadata, cover and converter version can be reused. A daily check looks for missing files. Allow storage for saved HTML, images, pending replacements and earlier versions.

## Organize and review articles

**Articles** starts in the **Unread** grid, newest added first. Pick **All**, **Unread**, **In Progress** or **Archived** and use the star to narrow any of them to favorites. Starting an article moves it out of Unread. Finishing it puts it in Archived even before sync. Archiving at 40% preserves your place. Unarchive to find it in In Progress again.

Press `/` to search titles, authors, publishers, sites and tags. **Filters** narrows results by metadata, collection, dates, progress, estimated minutes, highlights and preparation status. Sort by title to jump to a letter across all matching pages. The counts reflect the current search and filters. The review count in the Wallabag strip always includes all accessible pending replacements. Choose **Back to results** to return to your search.

Switch between grid, list and table. **Display** changes cover size, spacing, badges and where titles appear on artwork. Choose on the cover, below it or on interaction. The browser saves these preferences, sorting and filters separately for each account and independently of My Library. Search text and selections are temporary.

Open a cover or title in Articles to see its details, read or resume, browse highlights, update tags, manage collections or download the active EPUB. Other entry points such as search, author and publisher profiles and collections keep their normal book pages. Statistics count books and articles separately.

### Cover previews and reading time

After migration 0191, a background worker indexes up to 20 active EPUBs every 10 seconds. Pausing preparation also pauses new preview batches. Estimates use the article body at 200 words per minute, rounded up. Articles without estimates sort last and stay out of time ranges until indexed. Set **Max. minutes** to 9 for articles under 10 minutes.

If artwork is unavailable or a generated title card is positively identified, Articles lays out the headline and opening text as a first page. The preview does not change the shared cover or EPUB. Custom, locked and unrecognized artwork stays in place. A pending replacement keeps the current text and duration available until acceptance. Missing or unreadable files can show an unavailable preview. Check the preparation status and retry after correcting storage or source problems.

### Bulk edits and downloads

Use **Select** to choose individual articles across pages or **Select all loaded** for the current page. Use **Select all matching articles** to include every result. This freezes the original IDs on the server. New arrivals stay out, even if the total stays the same. Search and filter changes clear the selection. An inactive server selection expires after one hour.

Archive, unarchive, add or remove favorites, tags and collection memberships. Only the specified tags and memberships change. Keep the page open during the operation. Each batch rechecks access and eligibility for up to 100 articles. The result shows updated, skipped and failed counts. Retry an interrupted request from the same page to resume the original action.

With download permission, **Download ZIP** checks the files and shows eligible and skipped totals. Each ZIP can contain up to 250 active EPUBs and 8 GiB of file data. Narrow larger selections first. Pending replacements are excluded, and an existing readable version remains eligible. Demo accounts cannot bulk edit or download ZIPs.

### Metadata and author review

In Details, check the source credit and original URL. Approve a publisher once or reuse the decision by site or first path component. Prefer a path on sites that host multiple publications. Rules belong to the reader. A locked individual choice wins. A later article can use a matching rule, publication name or unambiguous alias. Retry preparation to apply a rule to an older unresolved article. The original publication and URL stay separate from the chosen publisher.

For missing authors, configure the vision model and budget in [AI providers](AI_PROVIDERS.md). Scans of saved articles can run in the background once enabled. The manual bulk action also covers archived entries. **Check original webpage** is a separate action. Review the evidence, then approve, correct or reject the suggestion. Only approved AI names become author links.

## Protect reading positions

A replacement is written to a new file. BookOrbit checks text and reading positions, then changes the active file path in a database transaction. A crash before commit leaves the prior version active. A retry rechecks the saved replacement and can reuse it after an interruption. Metadata updates reuse embedded images when the saved source digest matches. If the article body changed, exact unique quote matches and unambiguous resume context can be recovered automatically. A percentage alone needs review. If the original is missing and a highlight survives, review is required even when the replacement contains a single exact match.

Open a review to inspect the text without starting a reading session. Select the intended occurrence and resume point. A concurrent edit or new progress invalidates the preview. Refresh before accepting. Deferring keeps the proposal available. Cancel leaves the old edition active. A missing passage or unsupported bookmark, journal or device location blocks promotion. Keep the old edition and retry when the source is corrected.

For recovery, pause preparation and stop affected writes. Preserve the current files and database before restoring. The previous file path and position snapshot are in `article_revisions` under the owner and book ID. Compare those with the active path, annotation versions and latest progress in a restored copy. Preserve later edits. Restore the matching database and file versions together. Do not drop the additive tables or run an older importer against newly queued entries. Verify links and reading positions before resuming.

## Connect BookOrbit Literature

Create a **read-only** API key with **Wallabag sync**. If limiting the key to selected libraries, include **My Wallabag articles** and the intended book libraries. Add **Library download** only when local EPUB downloads are wanted. Enter the key in Obsidian's plugin settings. Do not put it in Markdown.

Run **Diagnose article access** in the Obsidian command palette. It sends only GET requests. It does not download EPUBs, modify notes or start a sync.

| Result                              | Next check                                                                                                            |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 401                                 | Check the server URL, account and key validity.                                                                       |
| 403                                 | Verify the account permission, key grant and library selection. A valid account alone does not grant Wallabag access. |
| 404                                 | Check the server version and API prefix. Older versions may lack just the access diagnostic.                          |
| 200 without entries                 | Check the connection, last sync, filters, pending jobs and permissions on the private library.                        |
| Articles visible without highlights | Check an article known to have highlights and the key's library scope.                                                |
| Download denied                     | Check the separate library download permission.                                                                       |

`GET /api/v1/wallabag/access` reports the effective permission and library checks without exposing article content. `GET /api/v1/wallabag/articles` returns ready articles and old active versions. Use `includePending=true` to include entries without file IDs. Preserve the nullable `source` object for attribution. Never treat an unavailable or filtered record as a deletion in Obsidian.
