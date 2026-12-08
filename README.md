# NoSQL Studio

Desktop workbench for NoSQL databases. DynamoDB first.

```
npm install
npm run dev        # Vite + Electron
npm run typecheck
npm run package:win -w @nosql-studio/desktop # Windows installer in release/
```

To build without Node installed locally, open **Actions → Build Windows installer → Run workflow** on GitHub.
Download the generated `NoSQL-Studio-Windows-Installer` artifact from the completed run.

## Run in Docker
```
docker compose up --build      # then open http://localhost:3000
```
Credentials: set `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` (and `AWS_SESSION_TOKEN`) in your shell or a `.env`
file and choose "Default AWS credentials", or choose "AWS profile" to use `~/.aws` (mounted read-only).
Set `STUDIO_AUTH_TOKEN` in `.env` for a deployment that is not only on the host loopback. It protects every `/api`
route and prompts browser users for the token once per browser session. The token is not persisted to disk or
included in saved connection data. Without the token, Docker remains suitable only for the documented localhost-only
use case.
SSO profiles work only while their cached login is fresh. The port is bound to localhost because the app has no login.
To use DyanoPilot in Docker, set `OPENAI_API_KEY` and/or `GEMINI_API_KEY` in your Windows environment or a `.env`
file; Compose passes them into the running server without baking them into the image. The server keeps both keys
out of the browser.

### Saved connections
Connections are saved to `connections.json` (Electron: your user-data folder, Docker: the `studio-data` volume).
Access keys are encrypted: with the OS keychain in the desktop app, and in Docker with the passphrase in
`STUDIO_SECRET` (AES-256-GCM). Without a passphrase Docker still saves everything except the keys. Keep the
passphrase stable, since changing it makes previously saved keys unreadable. Profile, default-credential and
Local connections never store secrets at all. The UI never receives stored keys back.
In File → Connections, use **Duplicate** to copy a saved profile (including its encrypted credentials), or
**Import**/**Export** to move connection settings as versioned JSON. Portable files never include access keys or
session tokens; imported access-key connections need their credentials entered again. Imports add new connections
and suffix colliding names rather than replacing existing entries.
Connections can be tagged Development, Staging, or Production. Production is read-only unless you explicitly
unlock writes for that session; the unlock is neither saved nor exported. HTTPS endpoints always verify their
certificates; an optional PEM CA replaces the system CA set for that connection. SSH tunnels run in the app host
(desktop or Docker server), pin the SSH host's SHA-256 fingerprint, and authenticate through OpenSSH using the
system agent or an identity-file path. Install OpenSSH client tools on desktop systems; Docker includes them. In
Docker, mount an identity file read-only and use its container path, or explicitly forward an SSH agent socket.

Try it without AWS: run DynamoDB Local (`docker run -p 8000:8000 amazon/dynamodb-local`), then pick
"DynamoDB Local" in the connect dialog.

### DynamoDB vector search
In a table's **Data** tab, choose **Vector search** and select an active vector index. Enter text to generate a
query embedding with OpenAI, or paste a JSON numeric vector directly; then set **Top K** (1-100). Index names and
dimensions are loaded from `DescribeTable`. Text is sent to OpenAI using the backend's `OPENAI_API_KEY`. Choose the
same embedding model used to build the index; the selected index dimension is requested from OpenAI automatically.
Results are returned in DynamoDB similarity order with the index's score shown separately from each item. The
connected AWS identity needs permission to call `dynamodb:SearchVectors`.

## Architecture
- AWS code runs in the privileged backend (Electron main process or Docker server). The UI uses a typed API through
  Electron's preload bridge or the web server; saved credentials are never read back into the UI.
- New engines = implement `DatabaseAdapter` (`packages/database-core`) and register it. The UI doesn't change.

## PartiQL editor
Toolbar → New PartiQL query (or File → New Query). Monaco editor with highlighting and table-name completion,
Ctrl+Enter to run, `?` parameters as a JSON array, paging, and local statement history. **Explain (estimate)**
checks table/index partition-key equality and predicts a likely keyed access or scan; it is a local heuristic, not
a DynamoDB execution plan, and does not run the query. Results can be viewed as a table, JSON, expandable tree, or
per-document tabs. Read-only connections can only run `SELECT`; the server rejects INSERT/UPDATE/DELETE. Note: a SELECT without a partition-key condition
may scan the full table and consume read capacity. The editor warns when it cannot recognize an equality condition
on the table's partition key; this is a best-effort warning, not a query validator. History entries restore both
statements and their parameter arrays. Page size is saved locally and
applies to each request, not the total capacity used; using Load more issues additional requests. PartiQL result
messages show the capacity units returned by DynamoDB when available. Write statements require confirmation.
Table scans show a rough whole-table read-capacity baseline from DynamoDB's approximate table size and ask before
each manually started scan. Filters do not reduce the capacity consumed, and the estimate can be low because reads
are rounded per item. Exporting all pages requires a separate confirmation; Max rows limits exported results, not
items evaluated or read capacity. Actual capacity is shown while the export runs.

Saved queries appear in the Server Browser. Use **Save** in a query tab to name it and optionally assign a folder
or favorite. Double-click a saved query to open it in a tab; parameter arrays are restored with it. Update saves
changes back to the same entry, and the trash action deletes it after confirmation. Saved queries are stored in
`queries.json` (desktop: your user-data folder; Docker: the `studio-data` volume).

### DyanoPilot
Open **DyanoPilot** from a PartiQL query tab to ask OpenAI or Gemini for DynamoDB help or query suggestions. Choose
the provider and model (`gpt-4o-mini` for OpenAI or `gemini-2.5-flash` for Gemini by default). Docker uses
`OPENAI_API_KEY` and/or `GEMINI_API_KEY` configured for its server; when running the desktop app, enter an OpenAI
key in the UI. An entered key is kept in memory only and is not saved. Each request refreshes and sends table metadata (declared
key attributes, indexes, and billing details) along with your prompts, current editor query, connection name/region,
and table names to the selected provider. DynamoDB is schemaless, so this metadata does not enumerate every
attribute present in stored items. Review generated PartiQL before applying it to the editor; DyanoPilot never
executes a query.

## Export and import
- **Export** (Data tab, or any SELECT in a query tab): JSON, JSON Lines, CSV, BSON, or DynamoDB PartiQL INSERT script,
  all pages, optional max rows, progress
  and cancel. It streams through a temp file, so big tables don't fill memory. A full export reads every item and uses
  read capacity. Unlimited exports require confirmation; Max rows limits output, not items scanned or capacity.
  CSV is lossy by nature: nested values become JSON text and null is written as empty. BSON is a
  concatenated-document stream; DynamoDB binary attributes map to BSON binary and sets retain the Studio `$set` tag.
  PartiQL SQL cannot represent binary attributes or empty sets, so those exports fail with a format-specific error.
  Finished exports are kept in the temp folder for 6 hours (Docker: needs free disk space in the container).
- **Import** (Data tab, read/write connections only): JSON array, JSON Lines, BSON, or one PartiQL `INSERT INTO … VALUE`
  statement per line. Preview checks records and keys; invalid records are skipped. JSON/BSON writes use batches of 25
  with retries for throttled items and overwrite matching keys. PartiQL imports are restricted to INSERT statements
  targeting the selected table; duplicate keys fail per DynamoDB INSERT semantics. Upload limit in Docker:
  `MAX_UPLOAD_MB` (default 512).

## Table and index management
Off by default. In File → Connections… turn Read-only off, then turn on **Allow schema changes** (it gates table,
index, backup, and recovery management and needs read/write, so read-only always wins). The toolbar badge then reads
"Read / write + schema".
- **Create table**: the **+** next to Tables. Name, partition/sort key with types, on-demand or provisioned, deletion
  protection and any number of global secondary indexes. Add access patterns to check whether the planned table keys
  or indexes directly support each read, and review the live design preview before creating. This is a key-match
  helper, not a complete workload/capacity advisor. It waits for ACTIVE before opening the table.
- **Indexes tab**: add or delete a GSI (the type of an attribute the table already uses is locked, so a clash can't be
  typed by accident). Status shows CREATING and flips to ACTIVE by itself.
- **Details tab**: edit capacity, TTL and deletion protection. Switching on-demand to provisioned also sets capacity
  on existing indexes, as DynamoDB requires.
- **Backups & recovery**: inspect and enable/disable point-in-time recovery, create, list, and delete on-demand backups, and
  restore either a backup or a selected restorable time into a new table. Restores never overwrite the source table.
  These actions use the same **Allow schema changes** permission switch and may incur AWS backup/restore charges.
  The AWS identity needs `dynamodb:DescribeContinuousBackups`, `dynamodb:ListBackups`,
  `dynamodb:UpdateContinuousBackups`, `dynamodb:CreateBackup`, `dynamodb:DeleteBackup`, `dynamodb:RestoreTableFromBackup`, and
  `dynamodb:RestoreTableToPointInTime` as applicable.
- **Delete** a table (trash icon in the tree, or the Danger zone) or an index: you must type its exact name, and the
  server checks it again. Deletion protection on the table still applies.
Local secondary indexes can only be defined at creation and aren't offered yet.

## Operation log
Every change made through the app is recorded: item writes and deletes, PartiQL writes, imports (with counts),
table and index changes, backup/recovery operations, and connects. Open it from the clock icon in the toolbar or View → Operation Log.
- Filter by kind or failures, search, and click an entry for the details (statement text, key, before/after copies).
- **Restore**: for a single-item write or delete the app copies the item first, so you can put the previous version back,
  or undo an item it created, with one click. It only works on a read/write connection to the same connection, and it
  replaces whatever the item holds now. The restore is logged too.
- Failed attempts are logged and labelled as failed; attempts blocked by read-only or schema switches are not.
- Deleting a table records what it looked like (keys, indexes, capacity, rough size). The data can't be restored from it.
- Stored as `operations.jsonl` (desktop: your user-data folder; Docker: the `studio-data` volume), readable only by
  you, newest 4,000 entries kept. It never contains credentials, but it does contain item contents (needed for
  restore), so treat it like the data itself. "Clear log…" empties it, and leaves one entry saying so.

## Status
- Done: shell, secure IPC, themes, saved connection profiles (encrypted keys, duplicate/import/export, environment
  safeguards, verified TLS and SSH tunnels), table explorer, item explorer (scan/query/vector search, paging, table/JSON/tree/document
  views, add/edit/delete), PartiQL editor (completion, history, variables, saved/favorite queries and local access-path
  estimates), JSON/CSV/BSON/PartiQL export and import, table and index management with access-pattern design preview,
  point-in-time recovery and on-demand backup/restore, scan/export cost guardrails, operation log with restore.
- Next: a read-only Streams and triggers panel.
