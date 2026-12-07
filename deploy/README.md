# Lespal pilot

The pilot serves the React app, sign-in, songs and lessons from the same HTTPS origin. It uses SQLite on the server’s persistent disk. The bundled fonts are served locally. Artwork lookup, artwork URLs and video embeds retain their existing external destinations. The standard build still targets GitHub Pages and Supabase.

## Local test

Use Node.js 24 LTS. The account command generates a password and stores only its hash. Save each generated password privately.

```sh
npm ci
npm test
npm run test:pilot
npm run build:pilot
node scripts/pilot-data.mjs account student@example.test
node scripts/pilot-data.mjs account teacher@example.test
npm run start:pilot
```

Open http://localhost:4173. The local account and database files are created in the ignored `private/` directory. Production account passwords are separate from Supabase. To rotate one, stop the service, rerun the account command for that email using the service paths, then start the service and share the new password privately.

## Contabo test instance

Build the pilot under `/opt/lespal-pilot` from the pilot branch. Use a stable public DNS name that points directly at the VPS, with no CDN proxy. The example hostname is `lespal-pilot.asundiev.com`. If it changes, update both deployment files.

1. Confirm that port 4173 is free. Install Node.js 24 LTS and point `ExecStart` in the service file at its installed binary. Create a system user and group named `lespal` with no login shell. The release directory needs to be readable by that user. Keep the source and build owned by the administrator.
2. From the release directory run `npm ci` and `npm run build:pilot`. Create the private state directory with `sudo install -d -m 0700 -o lespal -g lespal /var/lib/lespal-pilot`.
3. Generate credentials for two test accounts. Use the same variables when running the account command as in the service unit. For example:

   ```sh
   sudo -u lespal env \
     LESPAL_DB=/var/lib/lespal-pilot/lespal.sqlite \
     LESPAL_ACCOUNTS=/var/lib/lespal-pilot/accounts.json \
     /usr/bin/node scripts/pilot-data.mjs account student@example.test
   ```

   Repeat with the second email. Keep the output in the password manager used to share the test passwords.
4. Install `deploy/lespal-pilot.service` under `/etc/systemd/system/`, run `sudo systemctl daemon-reload` and start it with `sudo systemctl enable --now lespal-pilot`. Integrate the site block from `deploy/Caddyfile.pilot` with the active Caddy configuration. Validate the merged configuration with `caddy validate --config /etc/caddy/Caddyfile` before reloading Caddy. The app binds to loopback so Caddy handles public HTTPS.
5. Verify the new hostname from the UK and a Rostov-on-Don probe. `/api/health` checks SQLite and returns approximately 44 KB of sample data to catch partial-transfer failures. Confirm the HTML and its JS and CSS assets load too. A probe can confirm endpoint reachability. The teacher’s own device and network decide whether the pilot is viable.
6. With the VPN off, sign in from both locations using the synthetic accounts. Each user should create a lesson and a song and edit the other person’s entries. Reopen the page, check the saved content, and delete the test rows. Repeat from the teacher’s normal browser and network on another day. If their normal connection cannot reach Contabo reliably, run the same build on another host and repeat the test before importing data.

Both accounts have equal rights. Saves show immediately on the device that made the change. Other devices refresh on return, reconnection, or every 30 seconds while the app is visible. Stale saves and deletes return a conflict. A repeat of the same unconfirmed write within the open page can safely replay the original response. Removing a song linked to a lesson requires unlinking it first.

## Existing data

Use the current shared library in Supabase as the migration source. The historical CSVs predate later updates. Check the Supabase dashboard for project status or an available logical backup if the public endpoint fails. Use a recovered Postgres instance to extract the same tables if the project needs restoring. Copy only the shared workspace, using the ID in `src/lib/sharedWorkspace.js`. Run this SQL through an authenticated Postgres connection and save the single JSON result privately.

```sql
SELECT jsonb_build_object(
  'songs', (
    SELECT coalesce(jsonb_agg(to_jsonb(s) - 'user_id' ORDER BY s.id), '[]'::jsonb)
    FROM public.songs s WHERE s.user_id = :'workspace_id'::uuid
  ),
  'lessons', (
    SELECT coalesce(jsonb_agg(to_jsonb(l) - 'user_id' ORDER BY l.id), '[]'::jsonb)
    FROM public.lessons l WHERE l.user_id = :'workspace_id'::uuid
  )
);
```

`:'workspace_id'` is a psql variable. For example, run psql with `-v workspace_id=… -XAt -f export.sql` and redirect the result to a file in a private directory. Use an account with permission to read the two source tables. Keep database credentials, snapshots, and test passwords outside Git. Verify that the export parses and has the expected song and lesson counts.

After the VPN-free test passes, rehearse the import on a fresh database. Use `LESPAL_DB` to target it and run:

```sh
node scripts/pilot-data.mjs import /absolute/private-path/lespal-snapshot.json
```

The import writes both tables in one transaction, preserves record IDs, timestamps, and lesson-to-song links, and rejects a populated target. It reports counts and any links that were already unresolved in the source. Compare counts and sample older and recent notes, dates, counters and song links. Check the separately collected Soho LMS notes against the export if their inclusion matters. Record matches by date and text before considering a separate import.

For cutover, agree when you will both stop writing to the old app. Take a fresh export after that point and import it into an empty production database. Provision the two real accounts separately from the pilot credentials. Check the latest entries with both accounts before switching bookmarks. Keep the old deployment and snapshot available during verification. If either person writes to the new app before a rollback, retain a fresh backup and reconcile those new edits before resuming work in Supabase.

## Backups

Use SQLite’s online backup command instead of copying a live database file. Run this daily with the service account and database path. Give each backup a fresh filename.

```sh
node scripts/pilot-data.mjs backup /absolute/private-backup-path/lespal-YYYY-MM-DD.sqlite
```

Store an encrypted copy off the VPS. Keep the password-hash file in separate encrypted storage. Verify a backup by restoring into a separate state directory, running `PRAGMA integrity_check`, and checking the row counts and sample lesson links. Before reusing a restored database for production, clear its session table while the service is stopped to require a fresh sign-in.
