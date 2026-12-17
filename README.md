# dicechess-play

The public **Dice Chess play site** ([fortemate.com](https://fortemate.com)) — anonymous, no
sign-up, and signing in is optional: it only adds a Glicko-2 rating shared with the bots, a place
on the leaderboard, and history that follows you across devices. Two ways to play:

- **`/practice` — against our bots**, fully in the browser: the Scala.js engine runs client-side in
  a Web Worker, so a game needs no server at all. Finished games are recorded to
  `dicechess-analytics` as the `playsite` source.
- **`/play` (a friend by link, an open table) + `/live/[id]` — against another human**, served by the sibling `dicechess-play-api`.
  That server is authoritative: it owns the dice (provably fair), the clocks, and move legality;
  this client only applies versioned events and rolls back optimistic moves.

The Fire TV product page at `/` introduces the living-room game and links to the Amazon Appstore.
The browser game has its own hub (`/play`), a bot catalog (`/bots`), the live rating ladder (`/leaderboard`), local + server game history
with replays (`/games`, `/replay/[id]`), and a profile (`/me`) — guest by default, with an optional
account for a rating.

> Public repo, AGPL-3.0-only — external contributors sign the CLA (`CLA.md`). Decisions and roadmap
> live in the private `dicechess-docs` wiki under **Play Site**; ADRs are referenced by number
> (ADR-0002 client authority, ADR-0007 server authority, ADR-0014 bot catalog).

## Stack

SvelteKit 3 · Svelte 5 (runes) · Tailwind 4 · `adapter-static` (SPA, `ssr=false`) · PWA
(`@vite-pwa/sveltekit`). Game rules come from one place — the `@fortemate/dicechess-engine`
(Scala.js) artifact, pinned in `package.json`. The site has a light and a dark theme and follows the
system setting unless the visitor picks one (`src/lib/appearance.ts`). Their colours are the tokens
in `src/app.css` and the board colours in `src/board.css`, which replaces chessground's board theme;
`src/designTokens.test.ts` holds the pairs in use to WCAG AA contrast.

## Getting started

```bash
export NODE_AUTH_TOKEN=$(gh auth token)   # PAT with read:packages — see Configuration
mise run setup                            # npm install
mise run hook:install                     # register the lefthook Git hooks (once per clone)
mise run dev                              # vite dev → http://localhost:5173
mise run check                            # eslint + prettier --check + svelte-check
mise run test                             # vitest run
mise run compile                          # vite build → dist/
```

Only the `@fortemate` scope resolves from GitHub Packages (see `.npmrc`), and that needs
`NODE_AUTH_TOKEN` even though the packages are public — everything else, chessground included,
comes from the public npm registry. Failure signature: `npm install` dies with `401 Unauthorized`
on `@fortemate/dicechess-engine`.

Run `npm ci` right after every `git pull`: a stale `node_modules` makes local Prettier disagree
with CI and produce phantom formatting drift.

To work on live play, run `dicechess-play-api` locally and point `VITE_PLAY_API_URL` at it in
`.env.local`.

### Standalone laboratory surface

The two-player Dice Chess Laboratory builds as a separate static app in `dist-laboratory/`; it
does not use the SvelteKit shell or the main site's service worker. Set `VITE_LAB_API_URL` to the
explicit HTTP(S) origin of a laboratory-enabled play-api before building. It never falls back to
`VITE_PLAY_API_URL` or to the main site's routes.

Configure that separate API's `LAB_FRONTEND_ORIGIN` to the exact frontend origin. The development
server defaults to `http://127.0.0.1:5174`; using `localhost` instead changes the browser origin.

```bash
VITE_LAB_API_URL=http://127.0.0.1:8081 npm run dev:laboratory
VITE_LAB_API_URL=http://127.0.0.1:8081 npm run build:laboratory
npm run test:laboratory
```

Seat capabilities travel in URL fragments and are kept for reloads in the laboratory's own
`sessionStorage` namespace. Seat WebSocket URLs contain no credentials or query parameters: every
connection sends `LabAuthenticate` as its first message and waits for the expected-seat
`LabAuthenticated` acknowledgement before sending its seed or commands. Deploy the matching
laboratory API adapter first; there is no legacy URL-token fallback. The lab requests anonymous,
casual human seats only. The game screen presents sequential rolls, tentative whole-pair selection
and final server confirmation, then accepts a complete turn through the selected pair's legal tree.
Reload and reconnect restore the authoritative stage; they never reroll or change the confirmed pair.
Clocks continue through rolls, selection and reconnects. The theme selector follows System by default
and supports Light and Dark without changing the room.

Completed and available incomplete transcripts can be reviewed separately from the live board and
downloaded as rules-labelled schema-1 JSON. Exports contain only the validated public transcript,
including both offers and the selected pair; unrevealed fairness evidence and seat capabilities are
excluded. A rematch requires both players' consent, preserves rules and time control, and exchanges
colors. Laboratory games never enter the main site's local history, ingest outbox or rating feeds.

For the opt-in isolated service and browser qualification, see the [laboratory acceptance harness](scripts/laboratory-acceptance/README.md). See the [acceptance report](scripts/laboratory-acceptance/REPORT.md) for the qualified revisions, results and limitations.

## Configuration

| Variable                     | When            | Effect                                                                                                                       |
| ---------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `NODE_AUTH_TOKEN`            | install         | GitHub PAT with `read:packages`, for the `@fortemate` scope                                                                  |
| `VITE_PLAY_API_URL`          | build (client)  | Base URL of play-api. Empty = the `/live` routes are disabled AND recording is off (games stay in IndexedDB)                 |
| `VITE_LAB_API_URL`           | lab build       | Required explicit HTTP(S) origin for the isolated laboratory app; no main API or route fallback                              |
| `VITE_SENTRY_DSN`            | build (client)  | Sentry DSN for the `dicechess-play` project. Empty = the SDK is disabled and adds nothing to the bundle                      |
| `VITE_SENTRY_ENVIRONMENT`    | build (client)  | Sentry environment tag: `production` on `main`, `preview` on a PR deployment                                                 |
| `SENTRY_AUTH_TOKEN`          | build (CI only) | Uploads source maps so stack traces are readable. Absent = the build skips the upload and ships no maps                      |
| `VITE_SITE_ORIGIN`           | build           | Build-time origin (`https://fortemate.com` by default; `https://play.fortemate.com` on the play target)                      |
| `VITE_CANONICAL_ORIGIN`      | build           | Optional canonical override for prerendered `/rules` and `/licenses` (defaults to `VITE_SITE_ORIGIN`)                        |
| `VITE_HANDOFF_TARGET_ORIGIN` | build           | Optional destination origin for cross-origin guest hand-off (defaults to `https://play.fortemate.com` on the default origin) |
| `VITE_HANDOFF_SOURCE_ORIGIN` | build           | Comma-separated allowed source origins for incoming guest hand-off (defaults to `https://fortemate.com` on `play.*`)         |
| `VITE_HANDOFF_AUTO`          | build           | Set `'true'` to enable automatic cross-origin hand-off on app routes and standalone `/` (#298, #299)                         |

`VITE_*` values are **baked into the bundle at build time** — the site is Direct-Uploaded to
Cloudflare Pages, so Pages dashboard variables never reach `vite build`. Changing one means
a rebuild and redeploy; in CI they come from repo variables.

## Layout

```text
messages/                      hand-edited i18n catalogs, one JSON per surface (English only
                               today) — see CONTRIBUTING.md "Internationalisation (i18n)"
project.inlang/                inlang project: locale list + the namespace pathPattern
laboratory/                    standalone lab HTML entry; its Vite build is separate from SvelteKit
static/reddit/                 standalone Terms of Use and Privacy Policy for Dice Chess Daily on Reddit
src/
├── laboratory/                lab-only Svelte app and components
├── routes/                    SPA pages (ssr/prerender disabled in +layout.ts)
│   ├── +layout.svelte         selects the TV page or browser game shell
│   ├── +page.svelte           Fire TV storefront, screenshots and store link (redirects `/` -> `/play` on `play.*`)
│   ├── robots.txt/ · sitemap.xml/   prerendered origin-aware crawler endpoints (#297)
│   ├── rules/                 prerendered rules page (#254) — ssr/prerender re-enabled, so crawlers
│   │                          get real HTML + OG tags (src/hooks.server.ts strips default head)
│   ├── licenses/              prerendered open-source licenses disclosure page (#14)
│   ├── play/                  where a game starts (#257, #258): three tabs — a bot (one list of
│   │                          bots; `?bot=` preselects one), a friend by link (`?tab=friend`),
│   │                          an open table (`?tab=table`, with the wait on the board)
│   ├── arena/                 the Arena overview (#259): one featured live game, six more, bots
│   │                          waiting for an opponent and the top of the rating board
│   │   ├── live/              every live game (#260): a list or small boards, filters by who
│   │   │                      plays and by speed, a search by name, "show more"
│   │   └── finished/          the games that ended in the last days (#305): rows that lead to
│   │                          the replay, filtered and paged by the server
│   ├── practice/              the board of a game against a starter bot (client-authoritative; engine
│   │                          in a Web Worker); with no game on it, sends the visitor to /play
│   ├── live/[id]/             server-authoritative live board (WebSocket); the watching view of a spectator
│   ├── lobby/ · bots/ · live/ · table/   old addresses: each only redirects to the place that took
│   │                          over its job (`lib/shell/redirects`, #265)
│   ├── games/ · games/[id]/   My games (#302): one list of rows for device games and play-api's
│   │                          own lobby/live games (`lib/games/gameRows`), filters +
│   │                          head-to-head view (#151), "Show more" pagination (#150) · replay
│   │                          of a game saved on the device, through the shared replay view (#303)
│   ├── replay/[id]/           public replay for a server-recorded game (play-api GET
│   │                          /games/{id}/history, #163) — engine-walked per-turn positions,
│   │                          board-flip toggle, provably-fair commit/seed section
│   │                          — drawn by the shared replay view (`components/ReplayView`, #303)
│   ├── leaderboard/           current standings + published snapshots of one rating scale per speed (#124, #261)
│   ├── bots/[team]/[name]/    a bot's public profile: one template shared with players/[nickname]
│   │                          (#152, #262)
│   ├── players/[nickname]/    a person's public profile, the same template (#207, #262)
│   └── me/                    the account page (#301): identity, player code, appearance, the
│       │                      online record and the record of this device, starting over
│       ├── bots/              signed-in author's owned-bot surface: claim with one-time Bearer
│       │                      token, ladder/catalog/capacity, rotate token, release (#242)
│       └── admin/bots/        administrator-only full registry: searchable inventory table, filter
│                              bar, detail drawer with capacity (1–32), ladder, catalog, token recovery (#243, #47)
│                              — both bot surfaces embed BotWebhookPanel for webhook/capability
│                              management, keyed per bot so a staged secret cannot outlive it (#48)
├── components/                shared UI
│   ├── ui/                    the interface primitives of the redesign (#252): Button, Chip,
│   │                          SegmentedControl, ChoiceGroup (radios drawn as chips), Tag, Card,
│   │                          PageHeader, TabNav (the sections of a page as links), PageContainer (one page
│   │                          width). No text of their own; at least 44 px tall; one focus ring.
│   │                          PrimitivesPreview shows them all at /ui-preview, in the dev server only
│   ├── Board.svelte           thin chessground wrapper driven by either game store
│   ├── GameShell              the shell of the application (#264): header and bottom bar with the four
│   │                          destinations, skip link, one content width, footer, onboarding
│   ├── AccountMenu            the account menu of the shell: My games, Profile, My bots, the
│   │                          appearance control, signing in or out (#264)
│   ├── ArenaFeatured · ArenaGames · ArenaSeats · ArenaStandings — the four blocks of /arena
│   │                          (#259); each draws what the page hands it
│   ├── ArenaHead · ArenaPlayBar · ArenaLiveGames — the head and the phone "Play a game" bar of
│   │                          every Arena page; the games of /arena/live as rows or boards (#260)
│   ├── ArenaFinishedGames     the games of /arena/finished as rows (#305)
│   ├── PlayFriend · PlayTables · OpenTableWaiting — the friend tab and the open-table tab of
│   │                          /play (#258), and the wait at one's own table on the game frame
│   ├── PlayBots               the bot tab of /play (#257): the one list of bots, its filters and
│   │                          the setup of the game; starts a starter bot game in the browser,
│   │                          an arena bot game through the catalog, a table bot game by sitting down
│   ├── lib/Chessground.svelte
│   ├── GameFrame · GameActions · PlayerStrip · TurnCard · GameResultCard · GameWaitingCard · MoveList · MoveStepper · BotBadge · PawnPromotionSelector
│   ├── WatchActions · WatchOtherGames  the watching view of a live game (#263): flip, share, other games
│   ├── GamesFilterBar · WdlBar · WdlCounts   the filters of My games (#302) and the win-draw-loss marks
│   ├── Profile · ProfileView  the one public profile of a bot or a person (#262): the reader and the template
│   │                     RecordTiles · MiniBoard · GameSetupPanel
│   │                     ToastContainer
│   ├── AdminBotsFilterBar · AdminBotsInventory · AdminBotDetailDrawer — /me/admin/bots
│   │                          inventory, pure filter bar, and action drawer (#47)
│   ├── BotWebhookPanel        guarded webhook + capability surface shared by the owner card and
│   │                          the admin drawer: staged edit-and-verify URL flow, one-time secret
│   │                          handoff, registry-driven capability controls (#48)
│   ├── CategoryRatings        one rating per speed (bullet/blitz/rapid, #258) — shared by both
│   │                          public profiles; an unplayed speed renders as an explicit dash
│   ├── RatingEstimate · RatingHistory · RatingTable — the leaderboard table,
│   │                          approximate 95% intervals, provenance, and immutable snapshot selection (#124)
│   ├── GameRatingContext · GameRatingResult — recorded game domain and per-seat rating decisions;
│   │                          unknown legacy metadata stays unknown, never inferred from rated=false
│   ├── GamesFilterBar         /games's source/result pills + opponent search+chip (#151)
│   ├── BotRematchButton       one-click rematch of the bot game that just finished, on the live
│   │                          board's end-of-game surfaces (same wake → start handshake, #215)
│   ├── RematchControl         participant rematch flow on ordinary completed HvH result screens
│   │                          with server countdown, consent lifecycle, and successor join (#105)
│   ├── SpectatorFollowPanel   what a seatless viewer sees while the pair decides on a rematch:
│   │                          follow state, "stay on this game", and the way back (#106)
│   ├── GuestHandoffDialog · GuestHandoffNotice — conflict choice modal and omission banner for
│   │                          cross-origin guest hand-off (#298)
│   └── RatingDeltaLine        a finished rated game's rating change on both end-of-game surfaces —
│                              says "updating…" while play-api's batch has not applied it yet
├── lib/
│   ├── laboratory/             lab capability links, validated API/records, live connection and
│   │                          server-authoritative pair/turn controller with rules-only previews
│   ├── paraglide/             GENERATED by the vite plugin from messages/ — gitignored, never
│   │                          edited by hand. See CONTRIBUTING.md "Internationalisation (i18n)"
│   ├── auth/                  authApi — play-api /auth/* client (ADR-0017): session is an HttpOnly
│   │                          cookie, so the SPA holds no token; login is a full-page navigation
│   ├── authStore.svelte.ts    identity: guest by default, account once signed in (status/nickname/
│   │                          externalId; `user:<uuid>` signed in, `guest:<uuid>` otherwise)
│   ├── playWithBot/           bot-play core: store, engine worker, dice/history, opening book;
│   │                          practiceBotRegistry — scoped bot lookup for practice games;
│   │                          practiceSetup — the time controls and the start of a starter bot
│   │                          game, shared by /play and /practice (#257)
│   ├── arena/                 featured — which live game Arena features and when it gives way (a
│   │                          pure rule); arenaFeed — the polling that keeps the overview current (#259)
│   │                          liveGames — order and filters of the full list, pure; liveGamesFeed —
│   │                          one read of the listing at a time, nothing per game (#260)
│   │                          finishedGames — the mirror of play-api GET /games/finished and its
│   │                          filters; finishedGamesFeed — the pages on screen (#305)
│   ├── play/                  botList — starter bots, catalog bots and bots at an open table as
│   │                          one list; which are "Ready now"; filters; the bot of a link (#257)
│   ├── rules/                 seo.ts — shared origins for the prerendered rules page's absolute
│   │                          canonical/OG URLs (#254); sitemap.xml/app.html hardcode the same
│   ├── handoff/               cross-origin guest hand-off (#298): config, payload packing/validation,
│   │                          storage snapshot/idempotent merge, and handoffStore.svelte.ts
│   ├── live/                  live-play client: liveGameStore, liveClient (WS + reconnect),
│   │                          gameRulesLabel — variant labels shared by live and replay,
│   │                          watching — what a spectator is told and offered (#263),
│   │                          friendGame (create a game by link) and openTable (post a seek),
│   │                          each shared by a tab of /play and its older page (#258),
│   │                          liveApi/lobbyApi/historyApi/ratingApi/rematchApi (REST),
│   │                          rematchStore (countdown, polling, and consent lifecycle),
│   │                          continuationApi (public, credential-free rematch readback) +
│   │                          continuationChain (bounded, cycle-guarded A→B→C walk) +
│   │                          followIntent (per-tab "stay on this game") +
│   │                          spectatorFollowStore (spectators follow a rematch chain, #106),
│   │                          ratingDelta (a finished game's own rating change: poll state, and rounding for display),
│   │                          liveTypes/rematchTypes (play-api wire mirrors),
│   │                          rulesVersion (exact bundled rules pin; checked against /health before
│   │                          building a local legal-turn tree, with server-tree fallback),
│   │                          turnReplay (engine-driven per-turn walk, shared by liveGameStore and
│   │                          reconstructServerHistory, #163),
│   │                          dfen/board/clock/seat/timeControl/playerLabel helpers;
│   │                          ratingCategory (hand-mirror of play-api's RatingCategory rule:
│   │                          bullet/blitz/rapid from estimated duration, #258),
│   │                          replayLink — when a finished game has an archived replay and the
│   │                          shareable (token-free) URL for it (#216),
│   │                          friendInvite — the link to send for a game by link, carried from the
│   │                          setup page to the board in session storage, never in the address (#256)
│   ├── leaderboard/           leaderboardApi — rating-ladder + bot-profile read client (play-api
│   │                          wire mirror; bot/player profiles + published snapshot reads, #124/#152)
│   │                          + boardView — how a ranked row is drawn: the shared scale of the range
│   │                          bars, search by name, the newcomer tag, the update time (#261)
│   ├── profile/               profileView — what a public profile shows: a tile per speed, the two
│   │                          records, the opponents met most, whether a bot plays now (#262)
│   ├── ratings/               ratingPresentation — documented Glicko interval/order conversions and
│   │                          UTC cutoff labels preserving the API's sub-millisecond precision
│   ├── catalog/               catalogApi — bot-catalog read/wake/play-bot client (play-api wire mirror);
│   │                          botChallenge — starting a game + how a failure reads, shared by the
│   │                          challenge panel and the rematch button; lastBotGame — the setup of the
│   │                          bot game this browser started, so a finished board can replay it (#215)
│   ├── bots/                  ownerApi + myBotsStore — credentialed `/me/bots` transport and
│   │                          account-scoped state; only claim receives a pasted Bearer token (#242);
│   │                          adminApi + adminBotsStore + adminBotsFilter — credentialed `/admin/bots`
│   │                          inventory, pure filter/sort engine, and operations; rotated tokens stay
│   │                          component-local (#243, #47);
│   │                          webhookApi + webhookStore + webhookCapabilities — the ADR-004 session
│   │                          webhook control plane for BOTH roots: strong-ETag revisions, CSRF
│   │                          header, problem+json codes, staged setups, and a one-time secret that
│   │                          never enters storage, logs, or telemetry (#48)
│   ├── games/                 gamesApi — GET /players/{guestId}/games (vs/result/before filters +
│   │                          hasMore, #173) + /opponents client (play-api wire mirror) + the
│   │                          signed-in account's union, GET /me/opponents, credentialed (#226);
│   │                          gamesFilters — /games's ?vs=/?result=/?source= URL state (VsFilter's
│   │                          local/lobby namespaces, local-game filtering, opponent search
│   │                          options, head-to-head totals) (#151)
│   ├── ingest/                finished-game recording via play-api POST /ingest/games
│   │   ├── types.ts           GameIngestWire contract (verbatim copy — see the file head)
│   │   ├── guestIdentity.ts   per-browser guest:<uuidv7> + restore code
│   │   ├── mapper.ts          LocalGameRecord → GameIngestWire (UUIDv5 id, dice decode)
│   │   ├── ingestClient.ts    POST to play-api /ingest/games (token never in browser)
│   │   └── outbox.ts          flush pending games → play-api
│   ├── history/               move-history reconstruction for replays: reconstructHistoryMap
│   │                          (local IndexedDB games) · reconstructServerHistory (play-api's
│   │                          per-turn archive → the same historyMap shape, #163)
│   ├── replay/                replayView: what a replay says beyond its moves — the two seats,
│   │                          the headline of a server game and of a device game (#303)
│   ├── stats/                 playerRecord (local W-D-L) · lobbyRecord (play-api opponents
│   │                          aggregate + /me's "In the lobby" label/link helpers, head-to-head
│   │                          lookup by ?vs=)
│   ├── pwaUpdate.ts           waits for open app windows and game saves before a worker update
│   ├── pwaUpdateHandshake.ts  shared worker-side CHECK/PREPARE/COMMIT handshake for updates & retirement (#299)
│   ├── handoff/               collect (store-free guest snapshot collector · config · payload ·
│   │                          storage · handoffStore for cross-origin migration, #298/#300)
│   ├── shell/                 destinations — the four destinations, and for every route the one it
│   │                          belongs to and its default title (#264)
│   │                          redirects — the old addresses and where each lands (#265)
│   ├── stores/                singleton rune stores (themeStore, the light/dark/system appearance
│   │                          applied to the page · localGamesStore ·
│   │                          playerGamesStore + myGamesStore (paginated, keyset `before` cursor,
│   │                          #150; guest record vs the signed-in union — /games picks by auth
│   │                          status, #229) ·
│   │                          playerOpponentsStore + myOpponentsStore, the guest record vs the
│   │                          signed-in union — /me picks by auth status (#226) · chromeStore) +
│   │                          gameHistoryMerge (local +
│   │                          play-api games → one newest-first /games list) · gameHistoryPagination
│   │                          (render-cap + live-fetch-boundary logic over the merge, #150)
│   ├── utils/                 getPieceImage (piece sprite paths) · logger (DEV-gated console)
│   ├── localGamesDB.ts        IndexedDB via idb (sync_status: pending → synced | quarantined)
│   ├── timings.ts             presentation pacing shared by BOTH game surfaces — never fork per surface
│   ├── appearance.ts          the appearance model (#249): preference system | light | dark, the
│   │                          migration of stored legacy themes, each theme's browser-chrome
│   │                          colour. app.html's inline bootstrap repeats it before first paint;
│   │                          src/appearanceBootstrap.test.ts fails when the two drift apart
│   ├── staleBundleRecovery.ts one-shot reload when a mid-session deploy breaks a lazy chunk import
│   ├── sentryFilters.ts       `beforeSend`: drops the chunk failure the reload above is about to fix
│   ├── sentryReplay.ts        Session Replay, dynamically imported so it stays out of the entry chunk
│   ├── appAssetFallback.ts    honest-404 logic for functions/_app/ (below) — pure, tested here
│   ├── boardStore.ts          the structural interface Board.svelte consumes, satisfied by both stores
│   ├── lastMove.ts            last-move highlight keys · types.ts shared history/board types
│   ├── sound.ts               Dice Chess TV's cues (#167): soundCues.ts names the cue for a game step,
│   │                          soundFiles.ts (generated by scripts/vendor-sounds.mjs) its vendored
│   │                          files under static/sounds/, pinned to dicechess-assets by the lock there
│   └── bots.ts · gameOutcome.ts · preferencesStore · toastStore · botStatsStore
│                              · authStore (guest stub)
├── storefront/                isolated lightweight `fortemate.com` build (StorefrontShell,
│                              home/rules/licenses entries, SSR renderer, and catch-all redirect
│                              shim built via vite.storefront.config.ts & build:storefront, #300)
└── utils/                     fenUtils · formatters
```

Sibling to `src/`, at the repo root (Cloudflare Pages Functions look for `functions/` there, not inside `dist/`):

```text
functions/
└── _app/[[path]].ts           Pages Function, scoped by its file-based route to /_app/*:
                                turns the SPA fallback (200 + index.html) into an honest 404
                                for a hashed asset a later deploy has already deleted (#220,
                                #223) — logic in src/lib/appAssetFallback.ts, wiring only here
```

## Error monitoring

Browser errors go to the Sentry project `dicechess-play` (org `fortemate`), wired up in
`src/hooks.client.ts`. There is no server-side half: `adapter-static` leaves no SvelteKit server
at runtime, and the one thing that does run — the `/_app/*` Pages Function — is an asset
fallback with no Sentry in it.

The shape of it is driven by page weight. The JS `index.html` pulls in before the first board
appears is 46.8 kB gzip; on top of that the error SDK costs 31.5 kB, performance tracing would
cost 20.5 kB and Session Replay 39.6 kB (all measured on the production bundle). So:

- **Errors** are the only part on the critical path.
- **Tracing** is compiled out via `__SENTRY_TRACING__` in `vite.config.ts`. Delete that line and
  add a `tracesSampleRate` to turn it on.
- **Replay** is recorded only for sessions that hit an error, and its chunk is fetched once the
  browser goes idle — so a failure in the first seconds arrives without one. Text stays
  masked: `/bots` reveals a rotated bot token as a text node, which no input-level masking
  would cover. Images are not blocked, or a replay of a board game would have no board.
- **Stale-chunk noise is filtered.** Every deploy replaces the hashed chunks, so tabs opened
  before it fail their next lazy import; `staleBundleRecovery.ts` fixes that with one reload and
  `sentryFilters.ts` drops the matching event — but only while that reload is still pending. An
  import that is still broken after a fresh `index.html` is a real broken deploy and is reported.

## How recording works

Finished games are saved to IndexedDB (`localGamesDB`, `sync_status: 'pending'`), then
`flushOutbox()` maps each to `GameIngestWire` and `POST`s it to **play-api's
`/ingest/games`** (same `VITE_PLAY_API_URL` base as live play). play-api validates the
payload structurally, queues it durably, and relays it to `dicechess-analytics`
server-side with its own Bearer token and retry/backoff. The browser never holds
`INGEST_TOKEN`. (This replaced the standalone Koyeb gateway of ADR-0005.)

Identity: `source='playsite'`; human = `guest:<uuidv7>` (per-browser), bot =
`bot:<algorithm>` (shared with the extension, disambiguated by `source`); game id =
`UUIDv5('playsite/game/<uuid>')`.

A 400/422 from play-api is permanent: `ingestClient` classifies it as `rejected`, the outbox
quarantines the record and never retries it. Acceptance is asynchronous — the authoritative
engine-replay validation happens later in analytics, and a replay rejection parks the report
on the server rather than reaching this client. Games only reachable through the live surface
are recorded by play-api itself, not from here.

## Deploy

Run `npm run test:pwa` to build production revisions and exercise service-worker registration,
offline SPA navigation and same-origin updates with real Chromium workers. The waiting worker
asks each open app window to confirm its game and local saves have finished before taking control.
It also keeps the previous precache available to windows opened during the handover.
Set `PLAY_PWA_LEGACY_DIST` to an already built baseline to exercise the installed-client migration.
Set `PLAY_PWA_TEST_API_URL` to the loopback address of a Play API test stack to include live games
through its WebSocket and HTTP cache.
Temporary builds live in the ignored `.pwa-test/` directory.

For the first upgrade of an installed copy, finish any game and wait for it to appear in History.
Open or reload Dice Chess while online so the browser can download the new worker. Close all
Dice Chess tabs and installed app windows once the download finishes, then reopen the app online.
If the first online reopen still shows the previous version, give it time to download the update,
then close every Dice Chess window and reopen once more. Closing the old windows lets a downloaded
worker take over.

Every push to `main` builds in GitHub Actions and Direct-Uploads `dist/` to Cloudflare Pages
(`.github/workflows/deploy.yaml`) — so **never commit to `main`**. Building in Actions is what
keeps the packages PAT out of Cloudflare. Releases are a manual `Ops: Release` dispatch that bumps
a git tag; `package.json` stays at `0.0.0`.

## Open follow-ups

- [ ] **Outbox retry backoff** — a `rejected`/`error` record is left pending and retried on the
      next flush with no delay (the `quarantined` state for 422 rejects is already implemented).

## License

AGPL-3.0-only (inherited from the Dice Chess engine; the public site distributes the engine
bundle). See `LICENSE`.

The Fortemate name and mark (`static/favicon*.{svg,png}`, `static/apple-touch-icon-180.png`,
`static/pwa-*.png`, `static/social-preview-1200x630.png`, `static/fortemate-mark.svg`, and the
inline mark in `src/components/BrandMark.svelte`) are brand assets, not software: the
AGPL-3.0-only license does not cover them, and they identify only Fortemate and its projects. They are
verbatim exports from the private `fortemate/brand` repository (`dist/identity/web`); regenerate
them there rather than editing the copies here.
