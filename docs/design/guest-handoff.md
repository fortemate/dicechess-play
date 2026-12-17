# Guest Hand-Off: `fortemate.com` → `play.fortemate.com`

**Issue:** `fortemate/dicechess-play#298` (Epic `#295`: Move the game to `play.fortemate.com`)  
**Related:** `docs/design/play-fortemate-address-map.md` (`#296`), `#297`, `#299`  
**Last updated:** 2026-12-17

---

## 1. Problem

Anonymous visitors store their browser identity, preferences, local bot game history, ingest outbox, and tab session state inside origin-scoped storage on `https://fortemate.com`. Opening `https://play.fortemate.com` starts with empty storage on the new origin and would otherwise mint a fresh `guest:<uuidv7>` and strand local `/games` history and unsent `pending` outbox rows on the old origin.

The guest identity (`dicechess-play-guest-id` = `guest:<uuidv7>`) also acts as a bearer identifier for recorded guest statistics and later account claiming (`POST /auth/claim-guest`). It must **never** appear in URL query strings, HTTP `Referer` headers, server access logs, or Sentry/telemetry payloads.

---

## 2. Mechanism Comparison

| Option                                                                         | What it can carry                                                                                                                                                                                                        | What it cannot carry / failure modes                                                                                                                                                                                                                                      | Third-party visibility & replay properties                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Top-level navigation URL fragment (`#dc-handoff=v1u…` / `v1z…`)** _(Chosen)_ | `dicechess-play-guest-id`, allowlisted preferences/appearance/`botStats`/`lastBotGame`/`onboarded:*`, IndexedDB `local_games` (`pending` + history within 48 KB fragment budget), and tab `sessionStorage` pins/invites. | Oversized histories beyond the 48 KB URL-length budget (handled explicitly by prioritizing `pending` outbox records + newest games first and showing an omission banner when any records do not fit).                                                                     | Browsers never send `#fragment` in HTTP requests or `Referer`. Inline `app.html` bootstrap strips `#dc-handoff=…` synchronously via `history.replaceState` before SvelteKit or Sentry boots, and Sentry filters scrub `dc-handoff=` and `guest:<uuid>`. `issuedAt` (2 min TTL), `sourceOrigin` allowlist, and `document.referrer` checks reject stale/foreign links or require explicit confirmation. |
| **Hidden cross-origin iframe + `postMessage` bridge**                          | Arbitrary IndexedDB/localStorage payloads directly from `play.fortemate.com` asking an embedded `fortemate.com` iframe.                                                                                                  | **Broken by modern browser Storage Partitioning** (Chrome/Edge 115+, Safari, Firefox): an iframe embedded on `play.fortemate.com` receives an isolated, empty storage partition for `fortemate.com` and cannot read top-level `fortemate.com` `localStorage`/`IndexedDB`. | Requires opening third-party origin in an iframe and exposes `postMessage` listeners; useless when partitioned storage is empty.                                                                                                                                                                                                                                                                      |
| **Short-lived server-side encrypted/opaque exchange (`play-api`)**             | Full payload regardless of size via an opaque one-time code.                                                                                                                                                             | Fails when `VITE_PLAY_API_URL` is disabled/offline, adds stateful server infrastructure and storage for client-only preferences/history, and sends client state (and `guest:<uuid>`) to the backend even for offline `/practice`-only guests.                             | Server sees `guest:<uuid>` and un-ingested local records; single-use exchange still needs a cross-origin token in navigation.                                                                                                                                                                                                                                                                         |
| **Existing `/me` manual restore code**                                         | Only the bare `guest:<uuidv7>` string; re-reads server-recorded games if online.                                                                                                                                         | Cannot carry `pending` offline outbox records, unsynced local-only `/games`, `dicechess-theme`, preferences, `botStats`, or tab `sessionStorage`; requires every non-technical guest to find `/me`, copy a UUID, open the new site, and paste it.                         | Safe, zero-network fallback kept intact on `/me` for cross-device moves or manual recovery if a user declines automatic transfer.                                                                                                                                                                                                                                                                     |

---

## 3. Chosen Protocol & Security Properties

1. **Sender (`fortemate.com`) builds a signed-by-structure envelope (`HANDOFF_VERSION = 1`):**
   - Snapshot includes `guestId` (only if already persisted — `peekGuestId()` never mints an identity just to transfer), allowlisted `localStorage` preferences, IndexedDB `local_games` (prioritizing `sync_status === 'pending'` so unsent outbox games are preserved first, then newest `start_time` first), and tab `sessionStorage` (`FOLLOW_INTENT_KEY`, plus `dicechess-play-friend-invite` with its origin rewritten from `sourceOrigin` to `targetOrigin`).
   - Serialized JSON is kept uncompressed (`v1u.<base64url>`) when `<= 4,096` UTF-8 bytes or when `CompressionStream('deflate-raw')` is unavailable, and `deflate-raw` compressed (`v1z.<base64url>`) otherwise.
   - `packHandoffPayload` binary-searches the largest prefix of `localGames` fitting inside `HANDOFF_MAX_TOKEN_CHARS = 48 * 1024`, setting `totalLocalGames`, `omittedLocalGames`, and `omittedPendingGames` accurately.
   - Navigating via `window.location.assign(buildHandoffUrl(...))` preserves path, query string (such as `?tab=friend`, `?seat=…&as=…`, `?spectate=1`), and any existing non-handoff hash fragment.

2. **Immediate receiver strip before boot (`src/app.html`):**
   - An inline `<!-- handoff-bootstrap (#298) -->` script executes synchronously before `boot-watchdog`, SvelteKit, and Sentry initialization:
     - Extracts `dc-handoff=…` from `window.location.hash` and stores `{ token, referrer: document.referrer || '' }` in memory on `window.__dcPendingHandoff`.
     - Strips `dc-handoff=…` from the address bar immediately via `window.history.replaceState`, restoring any pre-existing non-handoff hash fragment.
   - `src/hooks.client.ts` / `src/lib/sentryFilters.ts` additionally scrub any `dc-handoff=…` or `guest:<uuid>` substrings from Sentry events and breadcrumbs as defense-in-depth.

3. **Validation, TTL & Origin Checks (`src/lib/handoff/payload.ts`, `storage.ts`):**
   - Bounded decompression enforces `<= 2 MiB` output before `JSON.parse` (defending against deflate bombs).
   - Validates `v === 1`, `sourceOrigin` against `HANDOFF_SOURCE_ORIGINS` (strict `new URL(origin).origin` comparison), and `issuedAt` within `[now - 2m, now + 60s]`.
   - Checks `document.referrer` captured by bootstrap:
     - Non-empty referrer from an unallowed third-party origin → **rejected silently** (`classifyHandoff === 'reject'`).
     - Empty referrer (privacy policy / browser referrer-stripping extension) → **never auto-applied**; shows confirmation dialog (`reason: 'unverified-referrer'`).

---

## 4. Storage Decisions, Conflicts & Edge Cases

- **Local games & unsent outbox:** Both `pending`, `synced`, and `quarantined` `local_games` records are carried and merged **idempotently by game `id`** into target IndexedDB (never overwriting an already-present `id`, and never silently dropping target games). If any `pending` record is imported and `isLiveEnabled()`, `flushOutbox()` runs automatically on `play.fortemate.com`. If `omittedLocalGames > 0` due to the fragment size budget, a dismissible banner (`GuestHandoffNotice`) tells the visitor exact carried/omitted counts (and notes that synced games remain accessible on the server under their guest ID / account).
- **Non-clobbering conflict handling (both orders of arrival):**
  - **Clean target** (no persisted `guestId`, zero IndexedDB games, no saved preferences) + verified referrer → auto-applied before `<GameShell>` mounts so child stores never mint a competing `guest:<uuid>`.
  - **Same `guestId`** + verified referrer (e.g., returning to `fortemate.com` during the parallel window and finishing another `/practice` game) → auto-merged idempotently by game `id`, preserving existing preferences on `play.fortemate.com` and updating `/me` views immediately.
  - **Existing target data (`different-identity`, `existing-data`, or `unverified-referrer`)** → target storage is left untouched and `GuestHandoffDialog` lets the visitor choose:
    1. _Keep current profile on `play.fortemate.com` and add missing games_ (default safe option),
    2. _Use the profile from `fortemate.com` and merge games_, or
    3. _Ignore transfer_.
- **Service Worker & Active `/practice` Games:**
  - Because `NavigationRoute` in `src/pwa-service-worker.ts` serves a cached shell offline/before SW updates, hand-off logic is embedded in the app shell (both automatic when `VITE_HANDOFF_AUTO=true` and manual on `/me` during the parallel phase). When `#299` retires `sw.js` on `fortemate.com`, cached SW tabs will still pick up or trigger hand-off.
  - During `VITE_HANDOFF_AUTO=true`, `+layout.svelte` checks `chromeStore.reloadHeld` and **defers automatic navigation** while a `/practice` game (or durable game save) is active in that tab, handing off immediately once the game finishes or saves settle.
