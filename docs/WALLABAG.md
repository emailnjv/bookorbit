# Wallabag articles

## Set up the integration

1. Generate a key with `openssl rand -hex 32`. Set `WALLABAG_ENCRYPTION_KEY` in the server environment or the Docker Compose `.env` file. Keep the key with your backups. Changing it requires users to reconnect.
2. For a Wallabag server on a private network, set `WALLABAG_PRIVATE_URL` to the exact HTTPS base URL, including the port and any path prefix. Use a certificate trusted by the BookOrbit server. Redirects are disabled. External article images cannot use this exception.
3. Apply the database migrations and restart the server. Grant the **Wallabag sync** permission to each participating user. Kobo requires its own sync permission and a paired device.
4. Create an API client in Wallabag. Open **Settings > Wallabag** in BookOrbit and enter the base URL, client ID, client secret, username and password. BookOrbit uses the password to obtain tokens and stores encrypted credentials for refresh. Reconnect with the same account if authorization expires.

## Read and manage articles

Save links in Wallabag. BookOrbit imports all entries in batches and writes EPUBs under `APP_DATA_PATH/wallabag`. Allow space for the entire archive. Conversion embeds up to 24 reachable JPEG, PNG or GIF images per article within a 12 MiB budget. Unavailable images fall back to their alternative text.

Open **Articles** to search titles, filter by tag or status, edit tags, favorite an article or archive it. **Sync now** starts a background sync. Scheduled sync runs every 15 minutes. The two apps merge independent edits and favor Wallabag on conflicts. Permanent deletion starts in Wallabag. BookOrbit checks for missing entries during a daily full sync and confirms each deletion separately.

Only unread articles are eligible for Kobo. Reading progress uses the existing EPUB reader and Kobo bookmark conversion. Finish an article to archive it. Sync the device again to remove it. Marking it unread makes it eligible again. Wallabag receives the archive state only. Reading time counts toward activity and streaks. Article completions do not advance book goals.

## Check a deployment

Save one unread entry and archive another. Confirm both open in Articles and only the unread one downloads to Kobo. Read partway through the article and sync. Check the passage in the web reader, then reverse the direction. Finish the article, sync both services and verify archive status and device removal. Check that the book goal is unchanged. Repeat after changing the source article to check bookmark behavior.
