# VMMS mobile offline database

The app creates `vmms_mobile.db` automatically on first launch using Expo SQLite.
The local repositories are the UI's data source whether the device is online or
offline. VMMS owns schedules, vehicles, and checklists on the backend; the mobile
app owns work-order progress while it is being entered offline. When connectivity
returns, synchronization pushes queued work-order progress to the backend and
pulls fresh authenticated snapshots from these endpoints:

- `GET /vehicles`
- `GET /maintenance-schedules`
- `GET /checklists`

Progress saved without a connection stays in SQLite with a pending marker. Once
online, the app sends it to `PATCH /maintenance-schedules/:id/progress`; accepted
progress is marked synced. The app then refreshes vehicle, schedule, and checklist
snapshots from the VMMS API (backed by PostgreSQL) and reconciles them into SQLite
in a transaction. Progress that the server has not accepted remains queued across
snapshot refreshes for a later retry. When network connectivity returns,
`SyncService` starts this synchronization automatically.

Authentication and synchronization are wired into `App.tsx`. The app signs in
through welinc-auth's mobile login route, stores the rotating refresh token and
access token in Expo SecureStore, restores valid sessions, and starts
synchronization while the authenticated dashboard is mounted. The core
integration is equivalent to:

```ts
import * as SecureStore from 'expo-secure-store';
import { SyncService } from './services/SyncService';

const syncService = new SyncService({
  apiBaseUrl: 'http://YOUR-LAN-IP:3000',
  getAccessToken: () => SecureStore.getItemAsync('accessToken'),
});

const stopAutoSync = syncService.startAutoSync();
// Later: stopAutoSync();
```

Create a local `.env` before starting Expo:

```powershell
Copy-Item .env.example .env
```

Then set `EXPO_PUBLIC_API_BASE_URL` to an address reachable from the selected
device. Restart Expo after changing this value.

Do not use `localhost` on a physical phone; use the backend machine's LAN IP and
ensure the phone can reach that port. Android Emulator commonly uses
`http://10.0.2.2:<port>` for the host machine.

The current backend list responses do not expose `updatedAt`. The mapper is ready
to use it when present, but currently performs an atomic full-snapshot
reconciliation: it upserts returned records and removes records absent from a
successful complete response. A failed or partial HTTP request never replaces the
last good cache. Local checklist `isChecked` values are preserved across refreshes.

Useful commands:

```powershell
npm ci
npx expo start
```

In the Expo CLI terminal, press `Shift+M` and choose
**expo-drizzle-studio-plugin**. Drizzle Studio opens in the browser and connects
to the on-device `vmms_mobile.db` database. Keep the app open on the device while
using the inspector.

## The app's one offline rule (VMMS and VRMS)

**The server's state wins; the person's intent replays only if it still makes sense.**
Each queued change records what the person saw when they made it. When it is sent,
the phone checks that it still applies:

- A change that adds something (a photo) always applies. A byte identical resend
  is answered as a duplicate, which counts as done.
- A change that sets a value to the same target (a step ticked) applies as last
  write wins.
- A change that moves a status applies only from the status the person saw. If the
  ticket is already at the target, it counts as done. Anything else becomes
  **Not applied** with the reason, and so does every later queued move of that
  ticket.

VMMS's offline save (a pending flag in each schedule's progress, last write wins on
one field) already follows this rule for a single field and keeps working as is.
`sync_outbox` is generic (its `system` column) so VMMS can move onto it later.

## VRMS tables (Repairs tab, VRMS spec 0035 and spec 0046)

VRMS creates its own tables in `vmms_mobile.db` with `CREATE TABLE IF NOT EXISTS`
(`vrms/repositories/ticketCache.ts`) and versions them with the `vrms_schema_version`
row in `sync_metadata` (currently `4`), never with `PRAGMA user_version`. Upgrades
from version 1 to 3 run in place with idempotent `ALTER TABLE` steps, keeping queued
outbox rows intact. Each connection sets `PRAGMA busy_timeout = 5000` so VRMS writes
wait if VMMS sync holds the lock.

| Table | Columns and what it holds |
|---|---|
| `vrms_tickets` | `id`, `owner_user_id`, `json` (list copy or full detail), `has_detail`, `in_mine`, `in_history`, `in_signoff`, `in_done`, `sort_key`, `updated_at`, `fetched_at`, `pending_count`. Holds cached tickets across the four independent lists, indexed by `(owner_user_id, in_mine, sort_key)`. Page 1 of a list replaces that list's flag in one transaction; a row is deleted only when all four flags are 0 and no outbox row targets it. `pending_count` counts this ticket's non-`not_applied` outbox rows. |
| `sync_outbox` | `id`, `system` (`vrms`), `owner_user_id`, `kind`, `target_id` (ticket id), `payload` (JSON body without `lastUpdatedAt`), `base_status` (moves only), `file_path` (queued photo path), `state` (`waiting`, `sending`, `not_applied`), `attempts`, `next_try_at`, `last_error`, `created_at`, `updated_at`. Indexed by `(owner_user_id, state, target_id, created_at)`. |
| `vrms_transfer_requests` | `id`, `owner_user_id`, `json` (`TransferQueueItem`), `fetched_at`. The chief's transfer queue copy, replaced in one transaction on refresh; a request decided on the phone is deleted locally at once. |
| `vrms_knowledge_entries` | `id`, `owner_user_id`, `json` (`KnowledgeEntryDetail`), `fetched_at`. Cached guides (spec 0044): those linked from cached ticket details, plus any opened online. A 404 drops the copy; rows no cached ticket links are deleted on list refresh. Since version 4 the JSON holds the guide's version, headline, Unsafe flag, parts and Applies to; an older copy, or one of an open ticket older than 15 minutes, is fetched again by the prefetch. |

VRMS also keeps per-person metadata in `sync_metadata` under `vrms_*` keys:

- `vrms_schema_version` (`4`, kept across sign outs) and `vrms_meta_owner` (the signed in user id; another person signing in deletes the other `vrms_*` keys and other owners' table rows).
- `vrms_mine_fetched_at`, `vrms_history_fetched_at`, `vrms_signoff_fetched_at`, `vrms_done_fetched_at`: last list refresh timestamps.
- `vrms_permissions`: last `GET /vrms/permissions/me` reply (`keys`, `version`, `modules`, `inRoster`, and `garages`).
- `vrms_garage_pick`: the garage id picked on To check and Team (`""` for all garages). Remembered per person and cleared on sign out or person switch; if the person loses access to that garage, the picker falls back to all garages. While a single garage is picked, To check and Team do not overwrite the all-garages cache (`in_signoff` and `vrms_team`); offline, the phone filters the cached all-garages lists by that pick.
- `vrms_transfers_meta` (`waitingCount`, `fetchedAt`), `vrms_team` (last all-garages open tickets and roster snapshot), `vrms_checked_by_you` (first page of jobs the chief verified), `vrms_inbox_page` (first page of grouped VRMS inbox items for offline fallback).
- `vrms_last_worked_ticket` (working-on bar fallback when no clock runs), `vrms_suggestions_local` (dismissed or sent suggestions by issue id), `vrms_transfer_options` (cached transfer reasons and available mechanics), `vrms_recent_people` (recently suggested mechanic ids), `vrms_hold_reasons` (hold reasons, so Put on hold opens offline), `vrms_not_followed` (the "why not" reason this phone last gave per issue, since the server doesn't send it back), `vrms_send_draft_<ticketId>` (unsent Send for verification answers), `vrms_review_marks_<ticketId>` (issue review marks for the current verification pass), and `vrms_photos_<ticketId>` (the ticket's last read Before and After photo list, `items`, `canAdd`, `fetchedAt`).

### VRMS outbox kinds and replay rules

Every mechanic write goes into `sync_outbox` first, online too, and is drawn on top of
the cached ticket until it is sent (`vrms/sync/overlay.ts`). A row is deleted only once
the server takes it, or the person cancels, dismisses or removes it. Chief decisions
(Verify and close, Return, Approve, Reject, Reassign, Move due date, and confirming or
rejecting a hold) are never queued and require a connection.

| `kind` | Replay rule (`vrms/sync/replay.ts`, `vrms/sync/replayRules.ts`) |
|---|---|
| `ticket.status` | Reads the fresh ticket first. Already at target status counts as done (and if moving into In progress with `clockEntryId`/`clockAt`, sends `time.start`). A status other than `base_status` becomes Not applied and marks later queued `ticket.status`, `time.start`, `time.pause` and `hold.*` rows on that ticket Not applied. Otherwise sends with fresh `lastUpdatedAt`. |
| `ticket.step` | Last write wins. Writes the returned `checkedAt` into the cached ticket before deleting the outbox row. |
| `ticket.photo` | Uploads the resized JPEG at `file_path` with its fixed `group` and `takenAt`, then refreshes the cached detail. A missing file becomes Not applied. Moving or removing a photo while it is still `waiting` edits its `group` or deletes the queued row and file instead of queuing another row. |
| `ticket.checklist` | Reads the fresh ticket first and checks `checklistVersion` (or matches `after` when edited on top of an earlier queued edit). Already matching steps count as done; a stale version or `STALE_CHECKLIST` becomes Not applied ("Someone changed these steps"). |
| `photo.move` | Sends `PATCH .../attachments/:attachmentId` with `VEHICLE_PHOTO` (Before) or `PROOF` (After) and refreshes the cached detail. `BEFORE_PHOTO_PROTECTED`, `NOT_YOUR_FILE` or other 4xx becomes Not applied. |
| `photo.remove` | Sends `DELETE .../attachments/:attachmentId` and refreshes the cached detail. A 404 counts as done. |
| `transfer.request` | Sends `POST .../transfer-requests` and refreshes the cached detail. Can be cancelled while `waiting`. `TRANSFER_PENDING`, `TRANSFER_NOT_ALLOWED` or other 4xx becomes Not applied. |
| `transfer.withdraw` | Sends `POST /vrms/transfer-requests/:id/withdraw` and refreshes the cached detail. `TRANSFER_DECIDED` becomes Not applied ("The chief already decided"). |
| `knowledge.suggestion` | Sends `POST /vrms/knowledge/suggestions`. Any 4xx becomes Not applied with the server's message. |
| `knowledge.flag`, `knowledge.not_followed` | Sends `POST /vrms/knowledge/feedback`. Any 4xx becomes Not applied with the server's message. A flag raised away from a ticket queues in its own lane (`target_id` `knowledge:<entryId>`); its waiting or refused state shows on the guide's screen. |
| `time.start`, `time.pause` | Stay in the ticket's lane with the tap time and client-generated `entryId` fixed at tap. Starting on truck B while truck A runs writes truck A's `time.pause` in the same transaction. Start work and Resume carry `clockEntryId`, `clockAt` and `clockSource` on `ticket.status` (leaving In progress carries `clockAt` and `clockSource`). On replay, `alreadyRunning: true` rewrites waiting time rows of that ticket to the server's entry id; a non-empty `trimmed` reply saves a dismissible `not_applied` note while counting the row as sent; a failed `time.start` marks only its matching `time.pause` Not applied without blocking later moves, ticks or photos. |
| `hold.start` | Spec 0049. Reads the fresh ticket first. From In progress it sends `POST .../holds` with `clockAt` and a fresh `lastUpdatedAt` (`shown`, kept for the card drawn while the row waits, is never sent). Already On hold with the same `expectedAt` counts as done; any other open hold or status becomes Not applied. |
| `hold.resume` | Reads the fresh ticket first. From On hold it sends `POST .../holds/current/resume`. Already In progress counts as done (with `clockEntryId`/`clockAt`, sends `time.start`); any other status becomes Not applied. On a ticket with a time log it carries `clockEntryId`, `clockAt` and `clockSource`, and a clock running on another truck is paused by a `time.pause` written in the same transaction. |
| `hold.date` | Reads the fresh ticket first. Sends `PATCH .../holds/current` only while On hold; a hold that already has the new `expectedAt` counts as done, any other status becomes Not applied. A refused date change leaves later moves alone; a refused `hold.start` or `hold.resume` is a refused move and marks later moves, time and hold rows Not applied. |

- Changes of one ticket are sent in order; tickets are independent (`vrms/sync/replay.ts`).
  No answer, a timeout, 401, 408, 429 or a 5xx retries after 5 s, 30 s, 2 min, then every
  10 min, starting over when the network comes back. On app start, `sending` rows reset
  to `waiting`.
- After a `mine` or page-1 `done` refresh, background prefetch (`vrms/sync/prefetch.ts`)
  fetches missing ticket details (up to 50, 4 at a time), transfer options and hold
  reasons (if older than 12 h), and linked knowledge entries.
- Queued photos live in `documentDirectory/vrms-outbox/<id>.jpg` and are deleted when
  sent, cancelled, removed or when the queue is cleared.
- Stored photos (already on the server) show offline: each list read (`useTicketPhotos`, and the
  prefetch for Assigned, In progress, On hold and For verification tickets) is kept under
  `vrms_photos_<ticketId>`, and a copy of each thumbnail is saved to
  `documentDirectory/vrms-photos/<attachmentId>.jpg` (the signed links change on every read, so the
  image cache can't serve them offline). The folder is deleted by `clearUserData`.
- A move's photo rule (`blockedBy`) counts queued photos and those stored photos, since the cached
  moves may be older than the upload. After a photo upload the ticket is read twice; if both reads
  fail, the cached ticket drops the rule that photo meets and the failure is reported to monitoring.
- Rows belong to one person. A sign out the person chose deletes them (after a warning);
  one forced by the session ending keeps them; another person signing in on the phone
  gets an empty cache and queue.
- Unsent Maintenance work (saved progress and photo removals) is named in the same warning. A forced
  sign out keeps the Maintenance database while it holds any; another person signing in clears it.
