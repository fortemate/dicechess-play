# Redesign 2026: design reference

**Epic**: [#247](https://github.com/fortemate/dicechess-play/issues/247)  
**Status**: reference for the sub-issues of the epic. Nothing on this page is implemented by this page.

The redesign was drawn on a design canvas that only the owner can open. This folder is the same material in a place every implementer and reviewer can read: the decisions, the tokens, where each current route goes, and an image of every screen with notes on its states.

When this page and a sub-issue disagree, the sub-issue wins: it carries the scope and the Definition of Done. This page shows what the result should look like.

## Contents

- [Decisions](#decisions)
- [Navigation](#navigation)
- [Where each current route goes](#where-each-current-route-goes)
- [Tokens](#tokens)
- [Layout and type](#layout-and-type)
- [Screens](#screens)
- [Not designed yet](#not-designed-yet)
- [About the images](#about-the-images)

## Decisions

Made by the owner:

- Two themes, light and dark, plus "follow the system". The default is the system setting.
- One palette, "Table green". There is no palette picker.
- The showcase table (`/table`) and the separate Lobby page are removed. Live games move to Arena, open tables move to Play.
- The featured game on Arena is the one with the highest sum of both seats' ratings. It stays until that game ends.
- Starter bots (they run in the browser), catalog bots and bots waiting at a table are one list on Play. A bot that waits at a table is marked "Ready now"; no empty board is shown for it.

Defaults taken from the design, open to change in review:

- "Create game" and "Open a table" take the visitor straight to the board, where they wait.
- The result of a game is shown in the side rail instead of a modal.
- Arena lives at `/arena` while the application shares its domain with the Fire TV storefront at `/`.
- The board and the dice follow the palette. A choice of board style may come later as its own small feature.

Not decided: moving the application to its own subdomain. The invitation link in the "waiting for your friend" images shows such a host only as an illustration.

## Navigation

Four destinations, the same on every screen size:

| Destination | What it holds                                                                                |
| ----------- | -------------------------------------------------------------------------------------------- |
| Arena       | Games being played now: an overview and the full list of live games.                         |
| Play        | Starting a game: against a bot, with a friend by link, or with anyone at an open table.      |
| Leaderboard | Current standings and published snapshots. Profiles of bots and players are reached from it. |
| Rules       | How the game is played.                                                                      |

- Desktop: a header with the brand link, the four destinations, "Sign in" and the account button.
- Phone: a top bar with the brand link and the account button, and a bottom bar with the four destinations.
- The brand link goes to Arena.
- The account menu holds My games, Profile, My bots, the Appearance control (System, Light, Dark) and signing in or out. On a phone it opens as a sheet from the bottom.
- During a game the site header and the bottom bar are not shown. A slim top bar has "Leave game", the title of the game and the sound switch.
- The tab row of Arena has Overview, Live games and Finished. [#305](https://github.com/fortemate/dicechess-play/issues/305) builds "Finished". "Tournaments" and "Matches" are shown marked "soon"; they are later work. See [Not designed yet](#not-designed-yet).

## Where each current route goes

| Current route                 | After the redesign                                                                                                                  | Issue                                                                                                                                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                           | Unchanged: the Fire TV storefront. The brand link inside the application now goes to Arena.                                         | [#264](https://github.com/fortemate/dicechess-play/issues/264)                                                                                                                                 |
| `/play`                       | Play, with three tabs. The bot tab is the default.                                                                                  | [#257](https://github.com/fortemate/dicechess-play/issues/257), [#258](https://github.com/fortemate/dicechess-play/issues/258)                                                                 |
| `/bots`                       | Redirects to Play. The bot list is the bot tab.                                                                                     | [#265](https://github.com/fortemate/dicechess-play/issues/265)                                                                                                                                 |
| `/practice`                   | A game against a starter bot, on the shared game frame. Its setup state redirects to Play.                                          | [#255](https://github.com/fortemate/dicechess-play/issues/255), [#265](https://github.com/fortemate/dicechess-play/issues/265)                                                                 |
| `/live`                       | Redirects to Play, friend tab.                                                                                                      | [#265](https://github.com/fortemate/dicechess-play/issues/265)                                                                                                                                 |
| `/live/[id]`                  | The same address. A player gets the game frame, including the waiting and the result states. A spectator gets the watching view.    | [#255](https://github.com/fortemate/dicechess-play/issues/255), [#256](https://github.com/fortemate/dicechess-play/issues/256), [#263](https://github.com/fortemate/dicechess-play/issues/263) |
| `/lobby`                      | Redirects to the Arena live games. Its list of open tables becomes the open-table tab of Play.                                      | [#265](https://github.com/fortemate/dicechess-play/issues/265)                                                                                                                                 |
| `/table`                      | Redirects to Arena. The page and the showcase code are removed.                                                                     | [#265](https://github.com/fortemate/dicechess-play/issues/265)                                                                                                                                 |
| `/showcase-preview`           | Removed.                                                                                                                            | [#265](https://github.com/fortemate/dicechess-play/issues/265)                                                                                                                                 |
| `/leaderboard`                | The same address, redesigned.                                                                                                       | [#261](https://github.com/fortemate/dicechess-play/issues/261)                                                                                                                                 |
| `/bots/[team]/[name]`         | The same address, on the shared profile template.                                                                                   | [#262](https://github.com/fortemate/dicechess-play/issues/262)                                                                                                                                 |
| `/players/[nickname]`         | The same address, on the shared profile template.                                                                                   | [#262](https://github.com/fortemate/dicechess-play/issues/262)                                                                                                                                 |
| `/games`                      | The same address, reached from the account menu ("My games"): one list for online games and games saved on the device.              | [#302](https://github.com/fortemate/dicechess-play/issues/302)                                                                                                                                 |
| `/games/[id]`, `/replay/[id]` | The same two addresses, one replay template: `/replay/[id]` for a game on the server, `/games/[id]` for a game saved on the device. | [#303](https://github.com/fortemate/dicechess-play/issues/303)                                                                                                                                 |
| `/me`                         | The same address, reached from the account menu ("Profile"), rebuilt as the account page.                                           | [#301](https://github.com/fortemate/dicechess-play/issues/301)                                                                                                                                 |
| `/me/bots`                    | The same address, reached from the account menu ("My bots"). Not redesigned in this epic.                                           |                                                                                                                                                                                                |
| `/me/admin/bots`              | The same address. Only its hard-coded colours move to tokens.                                                                       | [#250](https://github.com/fortemate/dicechess-play/issues/250)                                                                                                                                 |
| `/rules`                      | The same address, a header destination, restyled with its text unchanged.                                                           | [#304](https://github.com/fortemate/dicechess-play/issues/304)                                                                                                                                 |
| `/licenses`                   | The same address, linked from the footer.                                                                                           |                                                                                                                                                                                                |

New routes:

| New route         | What it is             | Issue                                                          |
| ----------------- | ---------------------- | -------------------------------------------------------------- |
| `/arena`          | Arena overview.        | [#259](https://github.com/fortemate/dicechess-play/issues/259) |
| `/arena/live`     | Arena, all live games. | [#260](https://github.com/fortemate/dicechess-play/issues/260) |
| `/arena/finished` | Arena, finished games. | [#305](https://github.com/fortemate/dicechess-play/issues/305) |

The old pages keep working until the new shell is switched on ([#264](https://github.com/fortemate/dicechess-play/issues/264)); the redirects and removals follow it ([#265](https://github.com/fortemate/dicechess-play/issues/265)).

## Tokens

![The Table green palette in the light and the dark theme, with sample controls and swatches](img/palette-table-green.webp)

### Interface

The variables are the ones `src/app.css` already maps to Tailwind names. The values are set by [#250](https://github.com/fortemate/dicechess-play/issues/250); this table repeats them.

| Variable             | Light     | Dark      | Used for                                                              |
| -------------------- | --------- | --------- | --------------------------------------------------------------------- |
| `--bg-app`           | `#f6f4ed` | `#17231d` | Page background.                                                      |
| `--bg-surface`       | `#fffef9` | `#202f26` | Cards, the header, the side rail.                                     |
| `--bg-surface-hover` | `#e6ecde` | `#314a39` | Sunk areas: the active destination, tags, clocks, pressed chips.      |
| `--border-subtle`    | `#d6dcd0` | `#425348` | Card edges and row dividers.                                          |
| `--border-strong`    | `#7f8d7f` | `#7d9082` | Edges of controls (at least 3:1 against the page and the card).       |
| `--text-primary`     | `#23352b` | `#f0f1e8` | Text.                                                                 |
| `--text-muted`       | `#59665c` | `#b4c0b3` | Secondary text.                                                       |
| `--accent`           | `#28513f` | `#c9dbc0` | The primary button, the active tab, links, the "won" mark.            |
| `--accent-content`   | `#ffffff` | `#20382a` | Text on the accent.                                                   |
| `--danger`           | `#ad3a28` | `#ffa594` | "Resign" and other destructive actions.                               |
| `--badge-accent`     | `#7a4a00` | `#f3bf74` | The highlight edge: the running clock and the die that can be played. |
| `--success`          | `#1f6b3a` | `#8fdba8` | The "live" mark.                                                      |

Variables added for the design, and the Tailwind name of each:

| Variable           | Tailwind name       | Light     | Dark      | Used for                                           |
| ------------------ | ------------------- | --------- | --------- | -------------------------------------------------- |
| `--bg-highlight`   | `highlight`         | `#fff2dd` | `#413622` | The running clock, "PLAYER" tags, the casual note. |
| `--text-highlight` | `highlight-content` | `#65451c` | `#f5ddb6` | Text inside those.                                 |
| `--danger-content` | `danger-content`    | `#ffffff` | `#3a120b` | Text on a filled destructive button.               |
| `--accent-hover`   | `primary-hover`     | `#1d3d2f` | `#dce9d5` | The primary button and a link under the pointer.   |
| `--scrim`          | `scrim`             | `#0a160d` | `#0a160d` | The veil behind a dialog, at 50 to 60% opacity.    |

Rules:

- Text meets 4.5:1 against the surface it sits on; control edges meet 3:1. `src/designTokens.test.ts` computes both from `src/app.css` and fails below them.
- Text of a status colour on a tint of the same colour (`bg-danger/10 text-danger`) stays readable up to a 15% tint for `danger`; the same test checks every strength in use.
- Colour never carries meaning alone. "Won" and "lost" are words next to their marks, a win share is a number next to its bar, and tags say "BOT" or "PLAYER".
- No component uses a palette utility (`bg-slate-*`, `text-red-*` and the like) instead of a token. The same test scans the sources for them; the showcase components are exempt until they are removed.

### Board and dice

Kept apart from the interface tokens, so a choice of board style can be added later without touching text contrast. They live in `src/board.css`, which also styles the squares, the marks and the coordinates of the board.

| Variable            | Tailwind name     | Light     | Dark      | Used for                                                 |
| ------------------- | ----------------- | --------- | --------- | -------------------------------------------------------- |
| `--board-light`     | `board-light`     | `#d9e0cb` | `#c1cfb4` | Light squares and the face of a die.                     |
| `--board-dark`      | `board-dark`      | `#7f9a7d` | `#66856b` | Dark squares and the edge of a die.                      |
| `--board-last-move` | `board-last-move` | `#dcd98a` | `#cfca78` | The two squares of the last move.                        |
| `--board-selected`  | `board-selected`  | `#f0c869` | `#e6bd5c` | The square of the selected piece.                        |
| `--board-coord`     | `board-coord`     | `#0a160d` | `#0a160d` | Coordinates, and the marks on squares a piece can go to. |

- Coordinates sit inside the squares: the rank in the top left corner of the first file, the file in the bottom right corner of the first rank. The ink meets 4.5:1 on all four square colours; `src/designTokens.test.ts` checks it.
- A die face is a light square with a dark-square edge, so a white and a black piece are both readable on it.
- A used die is dimmed. The die that can be played now carries the highlight edge.
- The small boards on Arena use the same variables.

## Layout and type

- One content width for every page: 1200 px at most, with 32 px of padding on each side on desktop and 16 px on a phone.
- Every control is at least 44 px tall, and no page scrolls sideways at 390 px.
- Every route has one `<h1>` and its own `<title>`.
- Page titles are set in a serif face (Georgia, then the system serif). Everything else uses the system sans-serif face. Clocks use the system monospace face so their width does not change as they run.
- A heading that contains a name of a bot or a player uses the sans-serif face. Old-style digits of the serif face make names with numbers hard to read.
- Cards have a 1 px edge and an 18 px radius; buttons and other controls have a 10 px radius. Only the main card of a page (the featured game, the setup panel) has a shadow.
- These rules are built into the primitives in `src/components/ui/`: button (primary, secondary, danger), chip, segmented control, tag, card, page header and the page container. A redesigned page is assembled from them. In the dev server, `/ui-preview` shows every primitive in every state in both themes.
- Keyboard focus is a 2 px ring in the accent colour, 2 px away from the control.

## Screens

Each section shows the desktop and the phone layout. Where a section has both themes, the second image is also a second state, so the two are not copies of each other.

### Arena overview

`/arena` · [#259](https://github.com/fortemate/dicechess-play/issues/259)

![Arena overview on desktop, light theme](img/arena-overview-desktop-light.webp)

![Arena overview on desktop, dark theme, with the account menu open](img/arena-overview-desktop-dark.webp)

| Phone, light                                                                   | Phone, dark, menu sheet open                                                                       |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| ![Arena overview on a phone, light theme](img/arena-overview-phone-light.webp) | ![Arena overview on a phone, dark theme, with the menu sheet open](img/arena-menu-phone-dark.webp) |

- The page has a fixed size however many games are running: one featured game, two more as small boards, four as text rows, then a link to all of them with the total.
- The featured game shows both players with their ratings and clocks, and the dice of the side to move. The running clock carries the highlight edge.
- Which game is featured: the highest sum of both seats' ratings; a seat without a rating counts lowest. The game stays featured until it ends, its final position is shown briefly, then the next one takes over. It never changes in the middle of a game.
- "Open seats" lists bots that are waiting at a table. "Take a seat" starts the game at once.
- "Standings" is the top five of one speed, with a link to the leaderboard.
- The dark image shows the account menu for a visitor who is not signed in: the invitation to sign in, My games, Profile, My bots and the Appearance control.
- Phone: the featured game is a compact card with "Watch"; "Play a game" sits above the bottom bar. The tabs scroll sideways inside their own row.

### Arena, all live games

`/arena/live` · [#260](https://github.com/fortemate/dicechess-play/issues/260)

![Arena live games on desktop, light theme, list view](img/arena-live-desktop-light.webp)

| Phone, light                                                                 |
| ---------------------------------------------------------------------------- |
| ![Arena live games on a phone, light theme](img/arena-live-phone-light.webp) |

- A list by default: White, Black, time control, move number and "Watch". The whole row leads to the game.
- "Boards" switches to a grid of small boards of the same games. It has no image here; it uses the small board of the overview.
- Filters: all games, with a human, bots only; a speed filter; search by name.
- The order is the featured rule: top rated first. The footer says how many are shown and offers "Show 25 more".
- Until play-api can order, page and filter the listing ([play-api#332](https://github.com/fortemate/dicechess-play-api/issues/332)), the client applies the order and the filters to the page it receives.

### Play: a bot

`/play` · [#257](https://github.com/fortemate/dicechess-play/issues/257), setup panel [#253](https://github.com/fortemate/dicechess-play/issues/253)

![Play on desktop, light theme, a starter bot selected](img/play-bots-desktop-light.webp)

![Play on desktop, dark theme](img/play-bots-desktop-dark.webp)

| Phone, light                                                    | Phone, dark                                                   |
| --------------------------------------------------------------- | ------------------------------------------------------------- |
| ![Play on a phone, light theme](img/play-bots-phone-light.webp) | ![Play on a phone, dark theme](img/play-bots-phone-dark.webp) |

- One list in two groups. Starter bots run in the browser, work offline and are never rated. Arena bots play online and are rated when the visitor is signed in.
- Each arena bot says what happens when it is chosen: "Ready now" (it is waiting at a table), "Wakes up in a few seconds", or "In a game now · you can queue".
- Filters: all bots, ready now, in your browser, rated.
- Choosing a bot fills the setup panel on the right: time control, colour, a note that says whether the game is rated and why, and one call to action.
- The setup panel is the same component for every way of starting a game. What it offers depends on the mode: there is no "No clock" for arena bots and no colour choice for an open table.
- Without a connection the starter bots still work, and the note under the button says so.
- A link can preselect a bot. "Challenge" links on profiles and in the watching view use it.
- Phone: the setup panel is a bar above the bottom navigation with a summary ("Greedy · 5+3 · Random colour"), "Change" and the call to action. "Change" opens the full panel.

### Play: a friend, by link

`/play`, friend tab · [#258](https://github.com/fortemate/dicechess-play/issues/258), invitation on the board [#256](https://github.com/fortemate/dicechess-play/issues/256), waiting state [#276](https://github.com/fortemate/dicechess-play/issues/276)

![Play with a friend on desktop, light theme, before the game is created](img/play-friend-desktop-light.webp)

![Game with a friend on desktop, dark theme, waiting for them to join](img/game-waiting-friend-desktop-dark.webp)

| Phone, light, before the game is created                                        | Phone, dark, waiting                                                                           |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| ![Play with a friend on a phone, light theme](img/play-friend-phone-light.webp) | ![Game with a friend on a phone, dark theme, waiting](img/game-waiting-friend-phone-dark.webp) |

- The tab explains the flow in three steps and uses the shared setup panel. Neither side needs an account.
- Games by link are casual. The panel says so, and points to an open table for a rated game against a person.
- "Create game" opens the board at once in the waiting state: the invitation link, "Copy link", "Share" where the device supports it, a "not joined yet" status and "Cancel this game". The clocks are shown but do not run until the friend sits down.
- The waiting state rests on play-api holding a game by link until both players have joined ([play-api#334](https://github.com/fortemate/dicechess-play-api/issues/334)); [#276](https://github.com/fortemate/dicechess-play/issues/276) builds it as drawn, with the time the friend has left in the status line. A server without that phase starts the game a few seconds after it is created; against it the board keeps the behaviour of [#256](https://github.com/fortemate/dicechess-play/issues/256): the invitation on a board that is already running, saying so, with "Hide the link" instead of the status and the cancellation.
- If the game ends before the friend sits down (the time to join ran out, or the friend cancelled), the board says that the game did not start and offers a new link. A link whose game was cancelled or expired says that the game is no longer available.
- The images show a placeholder where the seat token of the link would be.

### Play: anyone, at an open table

`/play`, open-table tab · [#258](https://github.com/fortemate/dicechess-play/issues/258), waiting state [#256](https://github.com/fortemate/dicechess-play/issues/256)

![Open tables on desktop, light theme](img/play-table-desktop-light.webp)

![Your open table on desktop, dark theme, waiting for an opponent](img/game-waiting-opponent-desktop-dark.webp)

| Phone, light                                                            | Phone, dark, waiting                                                                          |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| ![Open tables on a phone, light theme](img/play-table-phone-light.webp) | ![Your open table on a phone, dark theme, waiting](img/game-waiting-opponent-phone-dark.webp) |

- The list shows who waits, their rating, the time control, whether the table is casual or rated, and "Sit down".
- A rated table shows "Sign in to sit" to a visitor who is not signed in.
- Bots wait at tables too. They are the same bots that the bot list marks "Ready now".
- The setup panel opens the visitor's own table. There is no colour choice: the colour is drawn when the game starts. A visitor who is not signed in can open a casual table only.
- "Open a table" opens the board in the waiting state, the same as for a friend but without a link, with "Close the table".

### Game

`/practice` and `/live/[id]` · frame [#255](https://github.com/fortemate/dicechess-play/issues/255), turn card and move list [#254](https://github.com/fortemate/dicechess-play/issues/254), result [#256](https://github.com/fortemate/dicechess-play/issues/256)

![Game on desktop, light theme, your turn with two dice left](img/game-your-turn-desktop-light.webp)

![Game on desktop, dark theme, game over](img/game-over-desktop-dark.webp)

| Phone, light, two dice left                                                     | Phone, dark, before the roll                                                   |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| ![Game on a phone, light theme, your turn](img/game-your-turn-phone-light.webp) | ![Game on a phone, dark theme, before the roll](img/game-roll-phone-dark.webp) |

- Desktop: the board with a player strip above and below it, and one side rail with the turn card, the move list and the actions.
- Phone: a full-width board, the turn card below it and an action bar with labels: "Moves", "Offer a draw", "Resign". "Moves" opens the move list as a sheet.
- The turn card has these states:
  - before the roll: "Your turn" and the "Roll the dice" button;
  - after the roll: a sentence that names what can still be moved, and the dice, each with its piece name. A used die is dimmed and says "used";
  - the opponent's turn: whose turn it is and their dice. It has no image; it is the same card without controls;
  - game over: the outcome and its reason, the rating line, "Rematch", "New opponent" and a link to review the game. The board and the move list stay visible;
  - the two waiting states shown in the sections above.
- The move list has one row per turn: the dice that were rolled and the moves that were played, White's and Black's side by side. The turn in progress ends with "…". On a phone the list is a sheet.
- "Offer a draw" and "Resign" are labelled buttons. "Resign" keeps the existing two-press confirmation.
- The rating line says what happened to the rating in words. Nothing is computed on the client.

### Watching

`/live/[id]` for a spectator · [#263](https://github.com/fortemate/dicechess-play/issues/263)

![Watching a live game on desktop, light theme](img/watch-live-desktop-light.webp)

![Watching on desktop, dark theme, game over](img/watch-over-desktop-dark.webp)

| Phone, light, live                                                   | Phone, dark, game over                                                        |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| ![Watching on a phone, light theme](img/watch-live-phone-light.webp) | ![Watching on a phone, dark theme, game over](img/watch-over-phone-dark.webp) |

- The same frame as a game, without game controls and with a "You are watching" mark.
- The turn card says which side is to move and names its dice.
- The top bar has "Flip board", "Share" (copies the link) and the sound switch. When the board is flipped, the player strips and the coordinates follow.
- "Challenge" beside a bot leads to Play with that bot preselected.
- "More live games" lists three other games and links to all of them.
- At the end: the winner and the reason, the rating line, the existing wait for a rematch with "Stop following", and "Watch another game".
- Phone: the action bar holds "Moves", "Flip board", "Share" and "Other games".

### Leaderboard

`/leaderboard` · [#261](https://github.com/fortemate/dicechess-play/issues/261)

![Leaderboard on desktop, light theme, current standings](img/leaderboard-desktop-light.webp)

![Leaderboard on desktop, dark theme, a published snapshot](img/leaderboard-snapshot-desktop-dark.webp)

| Phone, light                                                             | Phone, dark                                                            |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| ![Leaderboard on a phone, light theme](img/leaderboard-phone-light.webp) | ![Leaderboard on a phone, dark theme](img/leaderboard-phone-dark.webp) |

- Columns: place, name, "Ranks at", rating, the 95% range, games, the record and the win share.
- "Ranks at" is the server's ordering value, the cautious end of the range. The lead line of the page explains it in one sentence.
- The range is a bar on one scale shared by all rows, with a dot at the rating and its numbers beside it. The order of the table is then visible in the bars.
- A newcomer with few games carries a "new" tag. The design does not set the threshold.
- The footer of the table says how many entries are shown and when the board was updated.
- Speed is a segmented control. A second control switches between everyone, bots and players, and there is a search by name.
- A visitor who is not signed in sees one line that invites them to sign in.
- "Published snapshots" is a second tab: a choice of saved dates, a sentence that says the numbers are frozen and cover bots only, and "Link to this snapshot".
- Phone: a row keeps the place, the name, the number of games and the win share on the left, and the rating with its range as text on the right. There is no bar.

### Profile

`/bots/[team]/[name]` and `/players/[nickname]` · [#262](https://github.com/fortemate/dicechess-play/issues/262)

![Profile of a bot on desktop, light theme](img/profile-bot-desktop-light.webp)

![Profile of a player on desktop, dark theme](img/profile-player-desktop-dark.webp)

| Phone, light, a player                                                              | Phone, dark, a bot                                                          |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| ![Profile of a player on a phone, light theme](img/profile-player-phone-light.webp) | ![Profile of a bot on a phone, dark theme](img/profile-bot-phone-dark.webp) |

- One template for both kinds of participant.
- A rating tile per speed: the rating, the range and the number of games. A speed without rated games says so instead of showing a zero.
- "Place N" on a tile needs the place from the server ([play-api#333](https://github.com/fortemate/dicechess-play-api/issues/333)). It is left out until then.
- A bot gets "Challenge this bot" and, while it plays, "Playing now · watch".
- A player gets a switch between competitive and training ratings.
- Two record tiles: against bots and against people. An empty one says "No games yet."
- The most played opponents: eight rows, each with a bar, the record and the win share, then a link to all of them.
- Recent games: eight rows with the result as a word, the opponent, the colour, how the game ended and when, then a link to all games.
- Phone: opponents and recent games are two tabs of one list.

### Arena, finished games

`/arena/finished` · [#305](https://github.com/fortemate/dicechess-play/issues/305)

![Arena finished games on desktop, light theme](img/arena-finished-desktop-light.webp)

![Arena finished games on desktop, dark theme](img/arena-finished-desktop-dark.webp)

| Phone, light                                                                         | Phone, dark                                                                        |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| ![Arena finished games on a phone, light theme](img/arena-finished-phone-light.webp) | ![Arena finished games on a phone, dark theme](img/arena-finished-phone-dark.webp) |

- The third tab of Arena. It lists games that ended recently, everyone's, newest first. The footer names the window ("the last 7 days"); the server sets it.
- A row: White and Black with their tags and ratings, the result in words with how the game ended, the speed, the number of turns and when it ended. The winner's name is bold and the other name is muted; the words carry the meaning.
- The whole row leads to the replay of that game.
- Filters: all games, with a human, bots only; speed; result; search by name. The footer says how many are shown and offers "Show 25 more".
- Phone and anything narrower than 1280 px: a row keeps both names with "won" or "draw" beside them, the speed and when it ended. The filters stay visible, as on the live games page; the "Filters" button of the image is not built.
- As built, a row has no "Replay" column and no "BOT" tag (the whole row is the link, and a person is the one tagged), and "Ended" is a date and a time rather than "2 min ago", because the list does not refresh itself.
- The listing is play-api's `GET /games/finished` ([play-api#343](https://github.com/fortemate/dicechess-play-api/issues/343)): the server sets the window, the order, the filters and the paging.

### Replay

`/replay/[id]` and `/games/[id]` · [#303](https://github.com/fortemate/dicechess-play/issues/303)

![Replay of an online game on desktop, light theme](img/replay-online-desktop-light.webp)

![Replay of a game saved on the device, on desktop, dark theme](img/replay-device-desktop-dark.webp)

| Phone, light, an online game                                                            | Phone, dark, a game saved on the device                                              |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| ![Replay of an online game on a phone, light theme](img/replay-online-phone-light.webp) | ![Replay of a device game on a phone, dark theme](img/replay-device-phone-dark.webp) |

- Decision: one template behind both addresses, like the profiles. `/replay/[id]` shows a game on the server, `/games/[id]` a game saved on the device.
- The site header stays: a replay is a page, not a game in progress. A link leads back to My games.
- The board has a player strip above and below it, with the time each side had left after the shown turn, and a stepper under it: first, previous, next, last, and "Turn N of M".
- The result card: the outcome and its reason, the facts of the game, each side's rating change as the server reports it, "These players played again right after" when there is such a game, a call to play the opponent again, and "Share".
- The move list has the format of the game frame: the dice and the moves of each turn. Choosing a turn shows its position. "Flip board" sits in its head.
- "Provably fair dice" gives the verdict of the check in one line and the seeds on demand.
- A game saved on the device has no rating lines, no fair-dice section, no "Share" and, when it was played without a clock, no clocks. Its card says that it is saved in this browser only.
- The position and the moves in the images are illustrations and do not belong to one game.

### My games

`/games` · [#302](https://github.com/fortemate/dicechess-play/issues/302)

![My games on desktop, light theme](img/games-desktop-light.webp)

![My games on desktop, dark theme, one opponent chosen](img/games-opponent-desktop-dark.webp)

| Phone, light                                                    | Phone, dark, one opponent chosen                                                            |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| ![My games on a phone, light theme](img/games-phone-light.webp) | ![My games on a phone, dark theme, one opponent chosen](img/games-opponent-phone-dark.webp) |

- One list for games on the server and games saved on the device. A control switches between All, Online and This device and shows the count of each.
- A result filter (any, won, lost, drawn) and a search by opponent name.
- When one opponent is chosen, a head-to-head card shows the record as numbers next to its bar, and "Clear opponent".
- A row: the result as a word, the opponent with their rating at the time, the colour played and how the game ended, the kind (rated, friendly, practice), the speed and when it was played. The whole row leads to the replay.
- The footer says how many are shown and offers "Show 25 more".
- Phone: a row keeps the result, the opponent and one line with the kind, the speed and the date.

### Account

`/me` · [#301](https://github.com/fortemate/dicechess-play/issues/301)

![Account page of a guest on desktop, light theme](img/account-guest-desktop-light.webp)

![Account page of a signed-in player on desktop, dark theme](img/account-member-desktop-dark.webp)

| Phone, light, a guest                                                                  | Phone, dark, a signed-in player                                                                  |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| ![Account page of a guest on a phone, light theme](img/account-guest-phone-light.webp) | ![Account page of a signed-in player on a phone, dark theme](img/account-member-phone-dark.webp) |

- Identity: a guest reads why to sign in and gets "Sign in with Google". A signed-in player gets the nickname with its form, a link to the public profile and "Sign out"; the page title is the nickname.
- Guest code: the code with "Copy code", and a form for a code from another device. For a guest it restores that identity on this device; for a signed-in player it links the code to the account.
- Appearance: the same System, Light, Dark control as the account menu.
- Online: a rating tile per speed (with the place for a signed-in player, when the server reports it), the record as four tiles, the three most played opponents and a link to My games.
- On this device: the record of games against the computer, with a link to those games.
- Start over: a new guest identity for a guest, deleting the account for a signed-in player. Both keep their existing confirmation.
- Desktop has two columns; a phone stacks the cards with the identity and the code first.

### Rules

`/rules` · [#304](https://github.com/fortemate/dicechess-play/issues/304)

![Rules on desktop, light theme](img/rules-desktop-light.webp)

| Desktop, dark                                                | Phone, light                                                 | Phone, dark                                                |
| ------------------------------------------------------------ | ------------------------------------------------------------ | ---------------------------------------------------------- |
| ![Rules on desktop, dark theme](img/rules-desktop-dark.webp) | ![Rules on a phone, light theme](img/rules-phone-light.webp) | ![Rules on a phone, dark theme](img/rules-phone-dark.webp) |

- A restyle only. The wording, the anchors and the page metadata do not change.
- The images shorten the later sections to one paragraph each. The page keeps their full text.
- The lead paragraph is followed by an illustration of one roll, then "The game at a glance" as four numbered cards.
- Each section has a serif heading. A list whose items begin with a bold statement becomes call-out rows.
- Desktop: the table of contents stays beside the article while it scrolls, marks the section being read and ends with "Play a game".
- Phone: "Play a game" comes right after the lead, then the contents as a collapsed "On this page".
- The page ends with the call to action and its two buttons.

## Not designed yet

Two tabs of Arena appear in the images without a design of their own: "Tournaments" and "Matches". They are later work, and no issue covers them yet.

The screens that [#266](https://github.com/fortemate/dicechess-play/issues/266) designed (the account page, My games, the replay, the rules page and the Finished tab of Arena) are in [Screens](#screens).

## About the images

- The images are exports of the design canvas at 1440 px (desktop) and 390 px (phone). Colours in them are compressed; take values from the token tables, not from an image.
- The data in them is illustrative. Names of bots and players are placeholders, and ratings and game counts are invented or were rewritten for the export. They do not describe real participants.
- Four other palettes were drawn before "Table green" was chosen. They are not part of this reference.
- The canvas remains the source the images were exported from. If a screen changes there, its image and its notes here are updated in the same pull request as the change of scope in the sub-issue.
