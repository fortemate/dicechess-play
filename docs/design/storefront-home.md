# Product Page Home After the Move to `play.fortemate.com`

**Issue:** `fortemate/dicechess-play#300` (Epic `#295`: Move the game to `play.fortemate.com`)  
**Status:** Decided and implemented  
**Last updated:** 2026-12-17

---

## 1. Context

Once `play.fortemate.com` serves the Dice Chess web application (`#297`), guest state migrates across origins (`#298`), and `fortemate.com` application routes redirect while retiring the legacy service worker (`#299`), `fortemate.com` hosts:

- `/` — the Fire TV storefront product page
- `/rules` & `/licenses` — search-indexed, prerendered HTML content pages (whose canonical origin remains `https://fortemate.com`)
- `/reddit/terms` & `/reddit/privacy` — static legal documents
- `robots.txt` & `sitemap.xml` — anchored on `https://fortemate.com`
- `/*` catch-all redirect + self-retiring `/sw.js` — forwarding any bookmarked old application URLs or returning legacy visitors to `https://play.fortemate.com` without interrupting games

Previously, shipping these from the SvelteKit SPA build meant every `fortemate.com` page carried the shared SvelteKit client runtime alongside game-repo commits triggering unnecessary rebuilds and redeploys of `fortemate.com`.

---

## 2. Options Compared

| Dimension                                            | Option A (Chosen): Separate Lightweight Build in `fortemate/dicechess-play`                                                                                                                                                                                                                                                                                                                                      | Option B (Rejected): New Standalone Repository                                                                                                                                                                                       |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Game & engine bundle on `fortemate.com`**          | **Zero.** `vite.storefront.config.ts` enforces a build-time module boundary banning `@fortemate/dicechess-engine`, `@lichess-org/chessground`, `src/routes/`, and game/API stores from all chunks.                                                                                                                                                                                                               | **Zero.** Separate repo has no engine/chessground dependencies.                                                                                                                                                                      |
| **Build & deploy isolation**                         | **Isolated.** `.github/workflows/deploy-storefront.yaml` uses explicit `paths:` triggers so game-only commits deploy only `play.fortemate.com` (`.github/workflows/deploy.yaml`).                                                                                                                                                                                                                                | **Isolated**, at the cost of maintaining a second repo, CI pipeline, Renovate/Dependabot config, Cloudflare Secrets, and CLA checks.                                                                                                 |
| **Brand assets, store links, design tokens**         | **Single source of truth.** Shares `static/tv/*`, `fortemate-mark.svg`, `src/board.css`/`src/app.css` tokens, and `messages/*.en.json` directly. Zero cross-repo synchronization drift.                                                                                                                                                                                                                          | **Duplicated or packaged.** Requires publishing/vendoring brand images, design tokens, and Amazon Appstore / Fire TV docs links across two repositories.                                                                             |
| **Prerendered search pages (`/rules`, `/licenses`)** | **Zero duplication & always in sync.** `/rules` and `/licenses` share `RulesPage.svelte` and `LicensesPage.svelte` with `play.fortemate.com`, while `fortemate.com` serves pure SSR-prerendered HTML + minimal hydration without `authStore` or `play-api`. `/rules` stays tightly synchronized with game rules copy in `messages/rules.en.json`, and `/licenses` stays accurate to `package.json` dependencies. | **Split ownership.** Moving `/rules` and `/licenses` to a separate repo decouples rules copy and third-party dependency disclosures from engine/client updates in `dicechess-play`, risking stale documentation and license notices. |
| **Legacy `#298`/`#299` redirect & SW retirement**    | **Single contract.** The storefront catch-all shim (`src/storefront/redirect.ts`) imports `src/lib/handoff/collect.ts`, `payload.ts`, and `src/pwa-retire-service-worker.ts` directly, guaranteeing IndexedDB schema (`dicechess-play-db`), `localStorage` keys, and the polite `CHECK/PREPARE/COMMIT` SW protocol never drift from `play.fortemate.com`.                                                        | **Brittle duplication.** Any change to `local_games`, guest keys, or `#dc-handoff` payload format in `dicechess-play` would require matching manual edits in a second repository.                                                    |
| **Build & install cost**                             | Builds in `< 2 s` via `vite.storefront.config.ts` (`dist-storefront/`). No engine/chessground chunks loaded; only `redirect.html` pulls the `idb` hand-off shim.                                                                                                                                                                                                                                                 | Fast static build, but duplicates Svelte/Tailwind/Vite toolchain upgrades across two repos.                                                                                                                                          |

---

## 3. Confirmed Decision

Choose **Option A**: keep `fortemate.com` inside `fortemate/dicechess-play`, split into:

1. **Storefront build (`npm run build:storefront` -> `dist-storefront/`):**
   - Configured in `vite.storefront.config.ts` + `scripts/build-storefront.mjs` and verified by `scripts/verify-storefront-bundle.mjs`.
   - Ships prerendered static HTML + lightweight JS for `/`, `/rules`, and `/licenses`, `/reddit/{terms,privacy}`, the self-retiring `/sw.js`, and explicit `_redirects` `200` rewrites from moved app/legacy routes (`/play`, `/arena`, `/games`, `/live`, `/leaderboard`, `/players`, `/bots`, `/me`, `/practice`, `/replay`, `/lobby`, `/table` + `/*` subpaths) to extensionless `/redirect` serving `redirect.html` (excluding storefront pages and assets).
   - Enforces at bundle time that **zero** engine, Chessground, game, or API-store modules enter any storefront chunk (and `idb`/IndexedDB code is confined to `redirect.html`).
2. **Independent path-filtered deployment (`.github/workflows/deploy-storefront.yaml`):**
   - Deploys `dist-storefront/` to Cloudflare Pages project `dicechess-play` only when storefront, `/rules`, `/licenses`, legal pages, hand-off/retirement shims, shared brand assets, or storefront build scripts change.
   - `.github/workflows/deploy.yaml` deploys `play.fortemate.com` (`dicechess-play-app`) on `push: main` (and keeps PR previews on `dicechess-play` for pull requests).
3. **Two-way cross-site navigation:**
   - `fortemate.com/` links `"Play in browser"` to `https://play.fortemate.com/play` (using the local `/play` hand-off shim when a legacy guest ID is present); `/rules` and `/licenses` header nav links lead directly to `https://play.fortemate.com/arena`, `/play`, and `/leaderboard`.
   - `play.fortemate.com` (`GameShell.svelte` when `IS_PLAY_ORIGIN` is true) links `"Rules"`, `"How to play"` to `https://fortemate.com/rules`, `"Open source licenses"` to `https://fortemate.com/licenses`, and `"Fire TV app"` to `https://fortemate.com/`.

Rollback remains instant: use Cloudflare Pages deployment rollback history on `dicechess-play` (to restore the previous deployment without modifying `play.fortemate.com` / `dicechess-play-app`).
