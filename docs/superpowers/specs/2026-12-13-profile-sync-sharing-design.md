# Profile, demo video, automatic sync and sharing

Builds on `2026-12-13-account-sync-design.md`.

1. **Profile**: name, photo, email, joined, last sign-in, reports and space used, the devices signed in with when each
   was last used; Sign out; Sign out all other devices (they lose access within an hour, when their token expires).
2. **How to use**: a button in the header playing a short, narrated, captioned video of the real app with made-up data.
3. **Automatic sync**: an account report saves itself a few seconds after a change. An open report checks for a newer
   version and offers to load it. A newer version is never overwritten.
4. **Sharing**: the owner adds a Google email as viewer or editor. The report appears for that person under
   "Shared with me". Editors save into it; viewers can only open it or keep their own copy. No email is sent.
   Changes appear after they are saved; there is no live co-editing.

Access is enforced by row-level security, not by the app: see `supabase/schema.sql`. A share counts only for a
Google sign-in with that email.
