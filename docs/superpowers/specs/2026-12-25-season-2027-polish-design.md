# Season 2027 polish: draft room, speed and season feel

**Date:** 2026-12-25
**Status:** Scope approved by the owner. Builds on `2026-12-02-season-2027-design.md`.
**Branch:** `season-2027-next`, from `season-2027`. Never merges into `master`.

Left for later by the owner: activity feed, weekly recap or email, hall of fame.
Not in scope: a mid-season swap or any other scoring change.

## Rules for every slice

- No database migration. Nothing here needs one.
- Keep the reveal rule: until everyone has locked, no response, page or error may
  tell a player or visitor anyone else's MVP or short.
- Finished and running races from 2026 must still render (`hasShorts` false, no draft clock).
- Works at 320, 390 and 1280 px wide, in light and dark, by keyboard, and with
  `prefers-reduced-motion`. No horizontal page scroll.
- Player names are free text and not unique. Key by player id.
- Plain, short copy. Numbers use tabular digits.

## Slices and file ownership

| Slice | Owns |
|---|---|
| A. Draft room | `DraftBoard.tsx`, `StockPicker.tsx`, `PickReveal.tsx` |
| B. Undo a pick | `draftClock.ts`, `draft.ts`, `api/admin/draft/undo`, the drafting section of `admin/page.tsx` |
| C. MVP, short and reveal | `DraftedPanel.tsx`, `ShortPanel.tsx`, a new reveal component |
| D. Speed | `prices.ts`, `quoteCache.ts`, price loading and `profileHistory` in `api/standings`, loading and polling in `page.tsx`, `PlayerHistory.tsx`, `next.config.ts` |
| E. Leaderboard and colours | `Leaderboard.tsx`, `StandingsSection.tsx`, `Chart.tsx`, `ProfileChart.tsx`, player palette |
| F. Season panels and finish | `SeasonView.tsx`, `SeasonPanels.tsx`, the awards part of `api/standings` |
| G. Passwords | `ProfilePanel.tsx`, `AdminPlayers.tsx`, `api/auth`, `api/admin/players` |
| H. Rules, borders, loading page | `GameRules.tsx`, `RulesPageContent.tsx`, `globals.css`, `Skeletons.tsx`, admin help text |

## A. Draft room

- On your turn the search box sits directly under the clock and above the board.
  The clock stays visible while you scroll and while the phone keyboard is open.
  Focusing the search box never scrolls the page.
- "Your turn" is unmistakable: the clock says so, the browser tab title says so,
  and a short sound plays once. The next player sees that they are next.
- At 30 seconds left on your own turn there is one visual change and one sound.
  Sound has a visible mute switch, remembered per browser.
- **Amends the 2026-12-02 UI rule on typed tickers.** Typed text is a search, never a pick.
  Enter chooses the highlighted result; a second, separate action locks the chosen asset.
  Arrow keys move through results. When search fails or finds nothing, an explicit
  "Use ticker XYZ" choice takes the typed ticker through the same preview and lock steps.
  The lock button always names the asset it will lock.
- Results that are already drafted, by the server's own issuer rule, are visible,
  marked "Taken by NAME", and cannot be chosen. The server stays the authority.

## B. Undo a pick

- Admin only: `POST /api/admin/draft/undo` with `{ pickIndex }`, the last pick the admin saw.
  409 when it is no longer the last pick.
- Allowed while the draft is paused, or once it is `drafted` and nobody has locked an MVP or a short.
- The draft returns to the moment that pick was made: same player, same slot and phase,
  and everyone's bank, overtime and drop numbers as they were then. The time that player had already
  spent on that turn stays spent. The clock is left paused and the turn gets a fresh, higher `seq`.
- Can be repeated, one pick at a time, back to the first pick.
- The undone asset is free to draft again.

## C. MVP, short and reveal

- After the last pick, each player sees at the top of the page that two secret choices
  remain, which one is done, and how many players are finished. Only counts, never names.
- Both choices use tappable cards with logo, ticker and name. Shorts are grouped by rival.
- When all are locked, a full-screen reveal goes through the players one at a time: MVP, then short.
  It can be skipped, replayed, and plays once per browser. It never plays on the admin page.

## D. Speed

- Opening the page shows the saved quotes at once, with their true time, then updates in the background.
  Only the "Refresh prices" button makes a person wait for quotes.
- Quotes are fetched up to 8 at a time, each exchange rate once per batch, and simultaneous
  visitors share one refresh.
- `GET /api/standings` no longer carries `profileHistory`. `GET /api/standings/profile?playerId=N`
  returns `{ profileHistory }` for one player when their row is opened, under the same reveal rule.
- JSON responses are compressed. Hidden tabs do not poll.

## E. Leaderboard and colours

- `api/standings` players gain `todayChange: number | null` and `todayPct: number | null`
  (value now against value at the previous close, using the same valuation rules; null when unknown).
- Rows show today's change and the gap to the leader. Rank movement appears only when there is some.
- On a phone, holdings show ticker, value and return without sideways scrolling.
- Player colours have at least 3:1 contrast on white and on the dark background and avoid the
  gain green and loss red. No two lines in one chart share a colour.

## F. Season panels and finish

- Shorts show who shorted whose pick, and the profit or loss so far, best first.
- Head-to-head lets you look back through past weeks.
- A finished race leads with the winner and a podium, then the awards, then the charts. It says
  "Ended", and adds a "Best Short" award when the race has shorts.

## G. Passwords

- A logged-in player changes their own password by giving the current one.
- An admin resets a player's password in any phase. The server makes a random temporary password,
  shows it once, and stores only its hash.
- Existing logins stay valid until their cookie expires.

## H. Rules, borders, loading page

- Rules show the race's real time bank, overtime shot clock, picks and amounts, including untimed drafts.
  The collapsed summary mentions the short.
- Borders default to a soft grey in light mode and a matching tone in dark mode.
- The loading page does not pretend the race is running before the phase is known.
