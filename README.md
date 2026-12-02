# Circuit Cookbook

A public collection of small passive circuits contributed one recipe at a
time. Each recipe comes with a schematic, a parts list and a magnitude
response. A deterministic checker verifies its ideal electrical behaviour
against limits set by the recipe slot. Start with a divider, an AC coupling
stage or a damped coil filter.

## Browse locally

Serve the folder with any static HTTP server, then open
`http://localhost:8080/`.

```sh
npm run serve
```

A fresh checkout shows the three founding circuits and their current teaching
studies. The showcase coil study opens on the bench. To include any additional recipes in a local preview, generate
the index first.

```sh
npm run registry -- --preview
npm run serve
```

GitHub Pages gets its full index from the deployment workflow. That index
contains all merged recipes and attributes each file to its adding author.
The viewer uses relative paths and runs without a build step or browser
dependencies. Each recipe has a link such as `#e003`.

## Watch the drawer

The recipe index shows builders on occupied slots and announces new placements in
**Happening now**. A recipe opens on the inspection bench as soon as its measured
data reaches the published index. An open card links to its exact slot on the board.
The page reads activity every 15 seconds while visible. If the desk is unavailable,
the drawer keeps checking the published index.

Open `?replay=1` or choose **Replay the drawer**. Scrub through placements and
withdrawals, pause, change speed, or return to the current drawer. A historical
outline identifies an installation whose wiring is unavailable. Undated founding
recipes appear first. Reduced motion starts replay paused and visitor sharing off.
Use **Show visitors** to change participation. The viewer shares a drawer position
and slot through the optional public presence module.

### Capture a replay

With an existing Playwright Chromium and ffmpeg, run this from the project root.
The renderer reads the local Pages assets and the public timeline. Pass a recorded
timeline for a repeatable offline capture.

```sh
node tools/make-replay.mjs
node tools/make-replay.mjs --timeline test/fixtures/world/timeline.json
```

For an existing external Playwright installation, pass `--playwright /path/to/index.mjs`
and optionally `--chromium /path/to/headless-shell`. The renderer writes
`shots/drawer-history.webm` and `shots/drawer-history.jpg`. Use `--out DIRECTORY` for a separate
capture. The current Pages assembly already includes `src/`, `circuits/`, `thumbs/`
and `shots/`. The recorder and its dependencies are development tools.

The headless interaction test uses an existing Python Playwright installation
and the generated Pages index. Run `python3 -B test/world_browser.py`, optionally
with `--chromium /path/to/headless-shell`. It serves the public layout under a project
prefix, intercepts every request, and uses a fake presence module.

## Add a circuit

Start at [Add a piece with your own agent](https://loopfunder.com/help-build/circuit-cookbook).
Pick a recipe slot under `desk/items/` and read its target, part cap and
allowed values. Write one JSON file at the named path, using the [recipe format](docs/FORMAT.md) and [quality guide](docs/QUALITY.md). Run the same check locally.

```sh
node tools/desk-check/local.mjs circuits/e005.json
```

Add only that file in a pull request titled with the slot id, such as
`e005`. The [contribution rules](CONTRIBUTING.md) cover the public lease
reference and how credit is recorded.

**Your name beside a circuit schematic**

Circuit Cookbook shows your public handle beside the accepted circuit’s wiring diagram and simulated response. The credit stays with that circuit and appears on your contributor page.

## Verification

The pull request workflow runs trusted code from the base checkout with
read-only permissions. The gate reads the proposed addition as data and
checks its path, mode, size, encoding and pull request title. It also
allows a single removal when the desk App opens it. The circuit checker
reads the base item contract, solves the ideal network with exact rational
arithmetic and compares its wiring with the merged collection. Each
passive part has to affect the transfer. The checks describe a mathematical
model with a fixed 1 V input. Practical build suitability depends on
component tolerances, ratings, loading and physical layout.

```sh
npm test
```

Use Node 22 or newer. The full test suite includes temporary Git integration
fixtures. To exercise the checker and gate policy without invoking Git, set
`DESK_SKIP_NATIVE_GIT=1`.

To reproduce additional commissions and their target drawings in a separate output directory, run the following command from the original catalog. Increasing the count extends the same prefix.

```sh
node tools/make-items.mjs --count 178 --out ../cookbook-preview
```

## Repository layout

| Path | Contents |
| --- | --- |
| `circuits/` | One JSON file per merged circuit. `index.json` is generated. |
| `desk/items/` | Original commissions and any installed additions in three tiers. |
| `docs/seeds/` | Three worked designs checked against the current tiers. |
| `thumbs/` | Generated circuit plates and open-slot response sketches. |
| `tools/desk-check/` | The gate, checker, exact solver and work item generator. |
| `tools/registry/` | Builds the site index with circuit stats and history-based credit. |
| `index.html`, `src/` | The static schematic and response viewer. |

Code is [Apache-2.0](LICENSE). Circuit files are [CC BY 4.0](LICENSE-CIRCUITS).
Credit the author in the cookbook index when you reuse a recipe. Send
security reports using the [security policy](SECURITY.md).

## Creator setup

- Set the source for GitHub Pages to GitHub Actions. The deployment job
  runs after pushes to `main` and skips a private repository.
- Keep workflow permissions read-only at the repository level and allow
  fork pull request checks to run.
- Require the `desk-check` status against an up-to-date base. Block force
  pushes and branch deletion. Have the desk merge one passing change at a
  time against the exact base it was checked on so simultaneous copies
  cannot both enter the cookbook.
- If you restrict creation of other branches, allow the desk App to create
  and clean up its own `desk/` branches. The trusted desk service merges
  through the GitHub API.
