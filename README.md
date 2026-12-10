# Chess Trainer

A personal web app (installable on your phone) that drills the opening lines in your **Lichess studies**.
Log in with Lichess, pick a study and chapters, and play through every variation move by move while the
app plays the other side. It also trains you not to blunder (see [Don't blunder](#dont-blunder)).

## Features

- **Lichess login** (OAuth, read-only `study:read` scope) to list and load your studies, including private ones.
  You can also open any public study by URL, browse another user's studies, or import a PGN file.
- **Every variation becomes a line.** Each root-to-leaf path in a chapter is a line you train.
- **Pick your side:** Auto (uses each chapter's board orientation), White, Black, or Both sides.
  Imported PGNs without an orientation get a best guess: the side whose moves branch is the opponent.
- **Line order:** shuffle, study order, or *weakest first* (unseen and recently missed lines first).
- **Weak lines:** every study page lists the lines you keep missing, worst first, with the move you most
  often get wrong. Each chapter shows its weak-line count. **Practice weak lines** drills just those, or tap one
  line to drill it alone. A line leaves the list after two perfect runs in a row.
- **Move through the current line:** step back and forward with the buttons or arrow keys,
  then **Resume**, or **Practice from here** to replay from an earlier position.
- **Feedback:** wrong moves snap back. If you play a move the study gives in a *different* variation, you're told
  it's also in the study (no penalty). After 2 mistakes (configurable) the answer arrow appears.
- **Hints:** first press highlights the piece, second shows the arrow.
- **Study comments, arrows and circles** are shown as you go. NAGs (`!`, `?!`, …) appear in the move list.
- **"Why this move?"** shows free Lichess data: cloud engine evaluation (top 3 lines) and master-game
  statistics. With an optional Gemini API key it also writes a short AI explanation (see below).
- Max depth, auto-advance, opponent delay, legal-move dots, sounds, board colours, dark/light theme.
- **Results** at the end: accuracy, perfect lines, time, and "Retry missed lines".
- **Works offline** (e.g. on a plane): the app itself is cached on the device, and **Download all for offline**
  on the home screen saves every study in your list. See [Using it offline](#using-it-offline-eg-on-a-plane).
- **Don't blunder:** practice finding a safe move in normal positions, rated with fresh games from other players or
  unrated from your own games. See below.

### Keyboard shortcuts (desktop)

| Key | Action |
| --- | --- |
| `←` / `→` | Step back / forward through played moves |
| `↑` / `↓` (or `Home` / `End`) | Jump to start / current position |
| `h` | Hint |
| `r` | Restart line |
| `n` / `p` | Next / previous line |
| `f` | Flip board |

## Don't blunder

**Don't blunder** (on the home screen) trains the habit of not throwing games away. It shows ordinary positions from
real Lichess games and asks for any move that doesn't lose. There is no single right answer: every move that keeps
your winning chances close to the best move counts.

Stockfish runs **on your device**. For each game it does a quick pass over every position, then looks closely at moves
that lost a lot of winning chances. It keeps a position only if:
- it's past the opening (move 5 on) and still undecided (25–85% winning chances for the side to move);
- at least 3 moves are safe, so it isn't a tactics puzzle with one winning shot;
- the player blundered there in the game. Some positions where the game move was fine are added too, so you can't
  assume there's always a trap.

After each move you see whether it was safe, the engine's best move, how much your move changed your winning chances,
the line that punishes a blunder, the safe moves (with arrows), and what was played in the game.

### Rated

Fresh positions from **other players' games**, with a rating that works like puzzle ratings.

- Your rating starts at your Lichess rapid rating (or 1500). It changes more for the first 30 answers, then settles.
- Positions come from players rated **100–300 above you**, taken from Lichess' recent rated arenas (hourly arenas run
  around the clock at every level, and need no login). Only that player's positions are kept.
- A position is as hard as the rating of the player who had to move. If they played fine there, it counts as 300
  easier. A safe move raises your rating and a blunder lowers it, Elo-style. Only your first try counts.
- Every **Start rated** downloads and analyzes a few new games. While you play, the app keeps about a dozen fresh
  positions ready in the background, so the next one appears instantly. The very first start takes a few seconds.
- Positions you missed can be reviewed (unrated) with **Review missed**.

### Your own games

Unrated practice with positions from your own games, including your opponents' blunders. Enter your Lichess username
(it defaults to the account you're logged in with), pick how many games, and press **Analyze new games**. Each run
analyzes your newest games that haven't been analyzed yet. Unseen and recently missed positions come first; a position
stops counting as missed after two safe answers in a row.

### Options and storage

**Time controls** pick which games are used, for both modes. **Counts as a blunder** sets how much winning chance a move
may lose compared with the best move: Strict 10%, Normal 15%, Lenient 22% (Lichess' win-chance curve). Moves the
analysis already looked at are judged instantly. Any other move is checked by the engine in about a second and
remembered.

Analysis takes about 5 seconds per game on a computer and longer on a phone. Keep the app open while it runs (you can
switch pages). Each finished game is saved straight away. Games with Lichess computer analysis are faster because their
evaluations are reused. Downloading games needs a connection; practising positions already analyzed works offline.

Positions, results, your rating and analyzed games are stored on the device, like study progress. **Delete all** clears
your own games' positions; **Reset rating** starts the rated mode over.

## AI explanations: does it cost money?

Short answer: **no, not for one person.**

- The engine and master-game data come from Lichess's free APIs and need no key.
- Written explanations use Google Gemini. Create a key at <https://aistudio.google.com/apikey> and paste it into
  **Settings → AI explanations**. The default model (`gemini-4-hydrogen`) is on Gemini's **free tier**, which
  is plenty for personal use. Answers are cached on your device, so asking about the same move twice
  doesn't use quota.
- **Choosing a model:** press **Test** once (or just reopen Settings) and the Model dropdown lists every model your
  key can use, with free-tier models first and paid-only ones labeled. If a model says it is experiencing
  "high demand", the app retries once automatically. If it still fails, pick another free-tier model from the
  dropdown that appears right in the "Why?" panel. Spikes are usually temporary.
- If you ever switch to a paid model or a paid tier, one explanation costs a fraction of a cent.
- The key is stored only in your browser's local storage and sent only to Google. Because the app is a static
  site there is no server to hide a key on, so don't hard-code a key into the source.
- LLMs can be confidently wrong about chess. The prompt includes the engine lines and master statistics to
  ground the answer, but treat it as commentary and check with the engine.

## Using it offline (e.g. on a plane)

Before you lose connection, **on the device you'll use** (on iPhone, inside the Home Screen app):
1. Open the app once while online, so it gets cached.
2. On the home screen, under *Your studies*, tap **Download all for offline**. Studies saved on the device get a
   ✓. Opening any study also saves it. Tap the button again later to update the saved copies.

Offline you can open saved studies, train, use hints, review moves, and see your weak lines. Results are saved and
count toward your stats as usual. **Don't blunder** practice also works offline: the engine is part of the cached app.
An **Offline** tag appears in the top bar. The "Why this move?" panel, Lichess login and analyzing new games need a
connection. On Wi-Fi without real internet (like unpaid in-flight Wi-Fi), Lichess requests
give up after 20 seconds, and the app falls back to your saved studies.

A study's owner can turn off PGN downloads on Lichess. Those studies can't be downloaded, but your own studies always can.

## Your progress

Per-line results (attempts, misses, which move you missed, perfect-run streak) are saved in the browser's
IndexedDB as soon as you finish each line. They survive reloads, closing the app, and restarting the phone.
The app also asks the browser to keep its data permanently. **Reset progress** on a study page clears that
study's statistics.

Progress is stored **per device and browser**, so your phone and your computer keep separate histories.
On iPhone, the Home Screen app has its own storage separate from Safari tabs, so train inside the installed
app. Installed web apps are also exempt from Safari's rule that clears data of sites unused for 7 days.

## Running locally

Requires Node.js 20.19+ (22+ recommended).

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (vitest)
npm run lint       # oxlint
npm run build      # production build in dist/
npm run preview    # serve the production build
```

Lichess login works on `localhost` too. Lichess doesn't require registering an OAuth app.

> **WSL note:** this folder lives on the Windows drive (`/mnt/c/...`). File-change events don't reach WSL there,
> so `vite.config.ts` turns on polling automatically in that case. If you run npm from Windows instead of WSL,
> delete `node_modules` and run `npm install` again (native build tools differ per OS).

## Deploying to GitHub Pages (free)

1. Create a new **public** repository on GitHub (free Pages requires public repos), e.g. `chess-trainer`.
2. Push this folder:
   ```bash
   git remote add origin https://github.com/<you>/chess-trainer.git
   git push -u origin main
   ```
3. In the repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. The workflow in `.github/workflows/deploy.yml` runs tests, builds, and publishes on every push to `main`.
   Your app will be at `https://<you>.github.io/chess-trainer/`.

The build uses relative paths, so it also works on any other static host (Netlify, Cloudflare Pages, …) or at a
domain root without changes.

### Install it on your phone

Open the site on your phone, then:
- **iPhone (Safari):** Share → *Add to Home Screen*.
- **Android (Chrome):** menu → *Install app* / *Add to Home screen*.

It then opens full-screen like a native app, and studies you've opened are available offline.

## How it works

- Static single-page app: React + TypeScript + Vite. No backend.
- Board: [chessground](https://github.com/lichess-org/chessground) (the Lichess board).
  Rules and PGN parsing: [chessops](https://github.com/niklasf/chessops).
- Engine: [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19, the lite single-threaded WASM build (about
  1.8 MB) in a Web Worker. It needs no special server headers, so it runs on GitHub Pages, and the service worker
  caches it for offline use. `vite.config.ts` copies it from `node_modules/stockfish` into `stockfish/` in the build.
- Data comes from the Lichess API directly in the browser (`/api/study/by/{user}`, `/api/study/{id}.pgn`,
  `/api/games/user/{user}`, `/api/tournament`, `/api/tournament/{id}/games`, `/api/user/{user}`, `/api/cloud-eval`,
  `explorer.lichess.ovh/masters`). Login uses OAuth 2 with PKCE, so no client secret is involved.
- Studies, per-line stats, blunder positions and AI answers are cached in IndexedDB. Settings and the Lichess token
  live in `localStorage`.

| Path | Purpose |
| --- | --- |
| `src/lib/study.ts` | PGN → chapters → lines (variations, comments, shapes, orientation) |
| `src/lib/trainer.ts` | Pure training state machine (move judging, hints, navigation, results, line ordering) |
| `src/lib/lichess.ts` | OAuth PKCE and Lichess API client |
| `src/lib/explain.ts`, `src/lib/gemini.ts` | "Why this move?" data gathering, prompt, and Gemini client |
| `src/lib/engine.ts` | UCI engine wrapper (one search at a time) and the browser Web Worker engine |
| `src/lib/blunders.ts` | Win chances, move judging, picking candidate positions, practice sessions |
| `src/lib/blunderAnalysis.ts` | Analyzing a game with the engine, and the background job that downloads and analyzes games |
| `src/components/` | UI (Home, StudySetup, Trainer, BlunderHome, BlunderTrainer, Board, settings and results dialogs) |

## License

GPL-3.0-or-later, because the app bundles chessground, chessops and Stockfish (all GPL-3.0). See [LICENSE](LICENSE).
