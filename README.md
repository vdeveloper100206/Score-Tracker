# Score Tracker

## Run locally

Open `index.html` directly in a browser or serve the folder:

```powershell
python -m http.server 8080
```

Then visit `http://localhost:8080`.

## Google Sheets storage

The backend uses these active tabs:

- `Files` has exactly four columns, in this order: `File ID`, `Collection Name`, `File Name`, `Created Date`.
- Each file has its own tab. Its first row contains the exact user-defined column names, in order; each following row contains individual cell values. There are no JSON columns in the active file storage.
- `Collections` stores collection IDs, names, colors, and icons so empty collections and existing collection identities remain available to the frontend.

File tab names are derived from collection and file names (`Work1_December_2026`); spaces and characters Sheets prohibits are normalized, and long names are shortened consistently. A name conflict with an existing tab is reported instead of overwriting that tab.

## Safe migration and backups

On the first request after installing the new backend, existing data is migrated only when the new `Files` and `Collections` registries are empty:

- The previous `Data` tab is read as a migration source and left unchanged. Migration uses only its recognized 11-column or 12-column region; populated cells outside that region are not overwritten or silently imported. Review the retained `Data` tab and preserve or archive extra data manually before removing it.
- Migration supports both the 12-column typed `Data` layout and the older 11-column layout (`ID`, `Collection ID`, `File ID`, `Name`, `Title`, `Color`, `Icon`, `Columns JSON`, `Values JSON`, `Created At`, `Updated At`). In the 11-column format, collection, file, and record rows are distinguished by which ID fields are populated.
- Previous `Collections` and old-schema `Files` tabs are renamed to timestamped `Backup_...` tabs before the new registry tabs are created. The previous `Records` tab is left untouched.
- If existing tabs have an unknown or mixed format, migration stops and reports an error without replacing their contents.
- Before a row edit/deletion, file column change, or file/collection deletion, the affected file tab is copied to a single rolling `Backup_<File ID>_...` tab. That backup is refreshed with the immediately previous table before each destructive change, so backup tabs do not grow without limit.

Review the spreadsheet and make your own spreadsheet copy before deployment. Migration backups and rolling file backups are retained; remove them manually only after verifying the data.

## Deploy without changing the existing URL or access

1. Open the **Score Tracker** spreadsheet, then **Extensions > Apps Script**.
2. Replace the Apps Script source with `apps-script/Code.gs` and save.
3. Use **Deploy > Manage deployments**, edit the existing Web App deployment, and select a new version. Keep its current access and execution settings unchanged; do not create a new deployment if you need to keep the current URL.
4. The frontend already has its Web App URL in `config.js`; leave that file unchanged.
5. Reload the website. `readAll` initializes or migrates storage on its first request.

## API actions

The existing JavaScript API contract is retained: JSON POST requests use an `action` query parameter and responses use `{ "success": true, "data": ... }` or `{ "success": false, "error": "..." }`.

Supported actions: `readAll`, `createCollection`, `renameCollection`, `deleteCollection`, `createFile`, `editFile`, `deleteFile`, `addRow`, `editRow`, `deleteRow`, and `saveFileConfig`. Collection/file relationships are maintained through `Collections` IDs and the collection name recorded in each `Files` row. Row IDs are derived from a file ID and physical row index; the frontend recalculates them after row deletion. Column IDs are derived from header positions and are not written as extra columns. An all-empty row cannot be saved because the requested file tabs have no extra ID/marker column.

The `FileConfigs` sheet stores formula and report-summary settings as JSON for each file. Formula values are persisted in the file's normal table columns, and summary settings remain separate from the daily records.

## Frontend request feedback

Backend requests show a non-blocking loading indicator with a spinner and an action-specific message. The initiating button is disabled until the request succeeds or fails; duplicate submissions are guarded, and errors are shown as notifications. Adding or removing columns is a local edit until the file changes are saved.

## CRUD smoke test

1. Create a collection and reload; confirm it remains available.
2. Create a file with distinct columns. Check that `Files` gains one row and a separate tab appears with the exact headers and no extra columns.
3. Add a row and inspect that each value occupies its own cell. Reload and verify it persists.
4. Edit a row and a file schema; confirm the values for retained columns are preserved. A rolling backup tab should be created or refreshed before destructive changes.
5. Rename a collection and file; confirm the relationship and per-file tab name update.
6. Delete a row, file, and collection using the existing UI. Confirm the active entries disappear and the corresponding backup tabs remain.

Use disposable data for testing. The existing deployment permissions are intentionally unchanged; if the Web App is publicly accessible, its API can be called by anyone with the URL.
