# Import reports into Articles

Save an occasional document with **Articles → Import**. For a weekly publication, set up a series and a dedicated connector. Reports are private to the account that imports them. BookOrbit keeps native articles, files and reading activity independent of Wallabag. The Wallabag library and its sync controls are still available from Articles.

## Enable an account

1. Back up PostgreSQL and the application data directory together. Deploy the server and client from the same revision. Apply the generated migrations with `cd server && pnpm db:migrate` or the regular Compose migration job. Check that `0200_native-article-imports` follows `0199_vocabulary_vault_sync`. The article migration includes the receipt rate index. For databases that already ran the article branch's `0199_native-article-imports`, the migrator recognizes the original SQL hash, applies the missing vocabulary migration and retains the existing articles.
2. Give the account **Native articles**. Grant **Create article series** for creating and renaming series. Grant **API keys** to manage connectors. Permanent issue deletion also requires **Delete books**. Device sync and downloads use the existing device and download permissions. Accounts restricted to specifically tagged books or genres cannot import untagged reports.
3. Start with a test owner. A first import creates a private, read-only managed library under `APP_DATA_PATH/reports/<userId>`. Leave this folder outside all regular library roots. Keep it on persistent storage shared by the process preparing reports and the server serving books.

## Import one item

Choose or drop a UTF-8 Markdown or HTML file up to 512 KiB, paste text, or enter a public page URL with the text field empty. Select **Preview article**, check the content, supply a title and source, then save. Opening the issue shows its preparation state and a link to the reader once the EPUB is ready. An unsuccessful preparation can be retried from the edition history.

For a private chat or a public conversation share, keep its URL in the source field and paste or upload the transcript. BookOrbit does not sign in to chat services or scrape their share pages. Use speaker labels on separate lines, such as `User:` and `Assistant:`, or a JSON array of `{"role":"assistant","content":"…"}` messages. A top-level `messages` array is also recognized. Choose selected replies, edit the final answer, or preserve the conversation with speakers. Check the preview. Only the chosen text becomes the article. A retained conversation link may still point to the entire chat.

Use Markdown tables, fenced code, linked sources, footnotes, inline or displayed TeX, MathML, Mermaid fences, or simple static SVG. Use embedded PNG, GIF or JPEG data for images in files and connector deliveries. Public page extraction tries up to 24 same-origin images within the document size budget. BookOrbit prepares equations and diagrams locally. It never runs imported app code. For an interactive artifact, export a static report and include the chart data or an image. Unsupported visuals fall back to text with a warning. Check the [technical sample](examples/report-sample.md) on the intended reader.

## Set up the weekly tracker

1. Open **Articles → Series and connectors**. Create `pq-signature-tracker` with the name **Post-quantum Signature Tracker**. Select a series name to see its issues. **Import issue** fills in the series key for you. Use a separate test series for the trial.
2. Create a connector named **Claude Duet** restricted to the chosen series. Choose its lifetime, up to 365 days. Copy the credential once. A connector may submit reports and check its own receipts. A connector with all destinations may also stage a temporary share. Grant automatic series creation only to trusted senders that need it.
3. Configure the sender with the displayed HTTPS MCP endpoint, ending in `/api/v1/articles/mcp`, and bearer authentication. Keep the credential in connector settings. Do not put it in the prompt, URL, artifact, or chat. The transport is stateless Streamable HTTP and exposes one tool, `import_article`. For an assistant without compatible authenticated tool calls, export Markdown and use Import.
4. Use **Save a test article** on the test series. This uses the HTTP API and creates a real issue or edition. Then test the tool interactively. Use a synthetic report before changing a scheduled task.
5. Schedule the trial with the Mac asleep. Check the Make artifact against the received text, citations, table, formula, diagram, footnote and unique final line. Confirm that no approval was needed. Record the tested size, delivery time and credential expiry. Only switch the live routine after this works. If a scheduled connector is unavailable or requests confirmation, keep the Make artifact and use a manual import.
6. Before expiration, issue a replacement, update the connector, test it, then revoke the old credential. Revocation leaves imported editions available.

Suggested instructions for a compatible routine are below.

> Keep the Make artifact. Also call import_article with the complete report as Markdown, including all citations and footnotes. Set source to Claude Duet and seriesKey to pq-signature-tracker. Use the original issue date in YYYY-MM-DD form. Give this send a unique deliveryId. Retry an interrupted send with exactly the same fields and ID. For a correction use the same issue date and a new deliveryId. Return the receipt and flag a missing or failed delivery.

## HTTP contract

Send JSON to `POST /api/v1/articles/import` with `Authorization: Bearer <article credential>`. This synthetic request has the same shape as the tool arguments.

```json
{
  "title": "Weekly test report",
  "source": "Claude Duet",
  "format": "markdown",
  "body": "## This week\n\nSynthetic report.\n\nEND-TEST-17",
  "seriesKey": "tracker-test",
  "seriesName": "Tracker test",
  "issueDate": "2027-01-11",
  "deliveryId": "tracker-test-2027-01-11-original"
}
```

A new submission returns HTTP 202 with `issue_created` or `edition_added`, an issue URL, edition number, `importId`, warnings and status. Poll `GET /api/v1/articles/imports/<importId>` until ready or failed. A replay returns HTTP 200 and `unchanged`. A changed payload reusing a delivery ID returns 409. Correct bad input on 400, replace expired credentials on 401, check permissions and destination on 403, reduce size on 413, and back off on 429. Use a new ID only for a new send. Retry IDs are scoped to a credential and owner. New submissions are limited to 30 per owner per minute.

Omit series fields for a standalone article. Use **Add edition** on its issue page for corrections. A series key and original issue date identify a recurring issue. The optional name initializes a new series when allowed. Renaming a series preserves its key. Changing a report's content or metadata creates another edition. Replaying an old edition will not move the default.

Each edition has a separate book and file. Highlights, progress, notes and bookmarks stay with that copy. **Make current** changes the preferred edition and records the restore. A job already in progress cannot undo that choice. **Delete issue and all editions** removes every copy and its reading history, then queues file cleanup.

## macOS Share menu and Finder

1. Create a separate connector named **Mac Share** with all destinations and automatic series creation disabled. Use an HTTPS BookOrbit origin and macOS with `/usr/bin/python3` available.
2. From the repository root run `/usr/bin/python3 -I scripts/macos/bookorbit-share.py --configure`. Enter the origin and credential at the prompts. The helper stores the credential in Keychain and installs itself under `~/Library/Application Support/BookOrbit`. Rerun setup when rotating the credential or updating the helper.
3. Open [Save to BookOrbit.shortcut](../scripts/macos/Save%20to%20BookOrbit.shortcut). Review its single shell action and add it to Shortcuts. Enable running scripts in Shortcuts if required. In its details enable the Share Sheet, Finder and Services as needed. The [builder](../scripts/macos/build-shortcut.py) recreates the signed shortcut on macOS.
4. Share one selection, Markdown file, HTML file or Safari link at a time. Confirm the filename before sending a file. Simple documents open the saved issue. Links and recognized conversations open a one-time, owner-only preview that expires after ten minutes. Sign in as the same BookOrbit account. Opening a preview creates no article.

## Operations and recovery

- A native preparation worker claims up to eight jobs per run with a three-minute lease. The worker retries interrupted jobs and marks an edition failed after four unsuccessful attempts. It stages and verifies the EPUB before publication. The previous readable copy remains available.
- Watch `report.import`, `report.prepare` and `report.cleanup` events. Inspect queued, processing and failed counts and the earliest due time in `report_editions`. Receipts and drafts are private. Avoid logging request bodies or authorization headers at a proxy.
- Set `PAUSE_REPORT_IMPORTS=true` on all server replicas and restart to stop new submissions and preparation while preserving reads. Revoke compromised credentials separately. Resume after correcting the problem and verify the last good edition before retrying failures. Keep a server version that recognizes the managed libraries, or restore a matched database and file backup before rolling back to an older version.
- For local verification, point `ARTICLE_TEST_DATABASE_URL` at a fully migrated disposable database and run `pnpm test:server`. For device HTTP tests set `DATABASE_URL` and `E2E_DATABASE_URL` to the same disposable database and set a test `JWT_SECRET`. From `server` run `pnpm exec vitest run test/koreader-articles.integration.test.ts test/article-library.integration.test.ts --maxWorkers=1`.
- On physical readers, mark the original at 60%, add three highlights, one note and one bookmark, then take it offline. Deliver a correction. Check that it starts unread, sync the original, restore it, and reopen both copies. A new device should see the current unread edition. Confirm that a previously delivered copy remains available while being read.
