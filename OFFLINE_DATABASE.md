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

## VRMS tables (Repairs tab, VRMS spec 0035 and its child 0001)

VRMS creates its own tables in `vmms_mobile.db` with `CREATE TABLE IF NOT EXISTS`
(`vrms/repositories/ticketCache.ts`) and versions them with the
`vrms_schema_version` row in `sync_metadata`, never with `PRAGMA user_version`.

| Table | What it holds |
|---|---|
| `vrms_tickets` | The signed in person's My tickets and History, list copy or full detail, plus `pending_count` (their waiting changes). |
| `sync_outbox` | One row per change made on the phone: `kind` (`ticket.status`, `ticket.step`, `ticket.photo`, `ticket.checklist`, `photo.move`, `photo.remove`, `transfer.request`, `transfer.withdraw`, `knowledge.suggestion`, `time.start`, `time.pause`), the request body, the status the person saw (`base_status`, moves only), the queued photo file, `state` (`waiting`, `sending`, `not_applied`), `attempts`, `next_try_at`, `last_error`. |

- `time.start` and `time.pause` stay in the ticket's lane (`target_id` is the ticket) with the tap time and client-generated `entryId` fixed at the tap. Starting on truck B while truck A runs also writes truck A's `time.pause` at the same time in one transaction. Start work and Resume carry `clockEntryId`, `clockAt` and `clockSource` on `ticket.status` (and leaving In progress carries `clockAt` and `clockSource`), so no extra time row is queued; if a move into In progress is already done at replay, it sends `time.start` with the same id and time.
- On `time.start` / `time.pause` replay: `alreadyRunning: true` rewrites waiting time rows of that ticket (in SQLite and in the current pass) to the server's entry id; a non-empty `trimmed` answer saves a dismissible `not_applied` note while counting the row as sent; a failed move marks later `time.*` rows Not applied, and a failed `time.start` marks only the matching `time.pause` Not applied without blocking later moves, ticks or photos.

- Every write goes into `sync_outbox` first, online too, and is drawn on top of the
  cached ticket until it is sent (`vrms/sync/overlay.ts`). A row is deleted only once
  the server took it, or the person dismissed or removed it.
- Changes of one ticket are sent in order; tickets are independent
  (`vrms/sync/replay.ts`). No answer, a timeout or a 5xx waits 5 s, 30 s, 2 min, then
  every 10 min, starting over when the network comes back.
- Queued photos live in `documentDirectory/vrms-outbox/<id>.jpg` and are deleted
  when sent, removed or the queue is cleared.
- Rows belong to one person. A sign out the person chose deletes them (after a
  warning); one forced by the session ending keeps them; another person signing in
  on the phone gets an empty queue.
