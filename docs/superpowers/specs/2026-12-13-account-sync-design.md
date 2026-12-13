# Accounts and sync

## Intent

Signed in with the same account, a person opens and edits the same reports on every device. Signing in is only for
sync: without it the app works as before and sends nothing anywhere.

## Behaviour

- **Signed out:** no request to Supabase, and the Supabase library is not even downloaded.
- **Sign in with Google**, from the header, in a separate window, so unsaved work in the tab is not lost.
- **Save to account** is chosen per report. The first upload of a report asks first and says that the rows are
  uploaded and that the site's owner can technically read them (not end-to-end encrypted). After that, Save updates
  the account copy. A copy can still be saved to the computer.
- **Start page:** signed in, it lists the account's reports (name, size, last change); each opens or is deleted.
- **Another device changed it:** the upload is refused, never overwritten. The app offers to save this one as a
  separate report. The same applies when the report was deleted elsewhere.
- **Another person signs in on the same tab:** the open report is not treated as theirs; saving it asks again.
- **Limit:** 50 MB per report (the free plan's file cap). A larger one stays local, with a message saying so.

## Storage

One `.odx` file per report in a private bucket, plus one row in `public.reports` (name, path, size, version).
Row-level security lets a signed-in person touch only their own rows and their own folder.

Each upload goes to a new path. The row is then changed only if its version is still the one this device opened.
Success removes the old file; failure removes the new one. No file is ever overwritten.

## Approaches

1. **One file per report (chosen).** Reuses the `.odx` format; deleting a report removes all of it. No live co-editing.
2. **Every row in the database.** Allows live co-editing later; far more work, and data is harder to remove.

## Not included

Live co-editing, sharing between accounts, offline queueing, end-to-end encryption, `.pbip` folders (they already
live in the person's own files).
