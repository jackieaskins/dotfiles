# CLAUDE.md

Personal Hammerspoon 2 config (`~/.config/Hammerspoon2`), written in TypeScript. It includes a tiling window manager (the TWM), documented in `docs/twm.md`: its setup, architecture, key decisions, the macOS and Hammerspoon behavior it relies on, and future plans. Read it before working on the TWM.

Milestones 1-10 (scaffold to JSON config) are done; `docs/twm.md` summarizes them under History. What's next is under Future work there.

## How it runs

- Hammerspoon 2 (installed: 1.0.0-beta.9) loads `init.js`, which does `require("./compiled/config.js")`, or, if that file is missing, shows an alert asking for a build and binds Meh R to reload. home-manager runs `npm ci` (when the lockfile changed) and `npm run build` on every switch (`nix/home/modules/hammerspoon2.nix` in the dotfiles repo).
- `tsc` compiles `src/**/*.ts` file by file to CommonJS in `compiled/` (gitignored). There is no bundler. `rootDir` is `src/`, so all source must live under `src/`.
- Two tsconfigs: `tsconfig.json` is the full project (sources and tests), used by `check-types`, ESLint and the editor. `tsconfig.build.json` extends it and excludes `src/**/*.test.ts`; `build` and `watch` use it, so tests never reach `compiled/`. Don't add other `.ts` files at the repo root: `include` has `"*.ts"` (for `hammerspoon.d.ts`) and anything else breaks the `rootDir` check. A Vitest config, if ever needed, goes in `vitest.config.mts`.
- `src/config.ts` is the entry point. It starts the ConfigReloader Spoon (from `cmsj/Spoons2`), which watches the config directory and reloads Hammerspoon 0.5 s after the last change to a `.js` file outside hidden folders and `node_modules/`, and only if `compiled/config.js` exists, so a build usually reloads once (sometimes twice in quick succession: the freshly loaded config can pick up the build's last file events). Its loop guard stops watching after three such early reloads in a row, until the next reload. `hs.spoons.use` installs it into `Spoons/` (gitignored) on first run. Meh R also reloads.
- The TWM lives in `src/twm/`. `src/config.ts` loads its config with `loadConfig` and calls `startTwm`. Hammerspoon's `require` resolves a folder to its `index.js`, so `import … from "./twm"` works.
- The TWM's config is `twm.jsonc` in the repo root (JSON with comments and trailing commas), read at runtime, not compiled. It's gitignored: each device has its own, usually a symlink (from home-manager) to a file outside the repo. Nothing watches it: reload (Meh R) after editing it or replacing the link. No build is needed. A config that can't be loaded logs its errors to the Console with their paths and starts the TWM empty, without touching the saved state. `twm.schema.json`, generated from `TwmJson` in `src/twm/config/json.ts`, gives the editor completion and checks; the loader (`src/twm/config/from-json.ts`) does the real checking.
- `hs` is an ambient global typed by `hammerspoon.d.ts` at the repo root. It's a gitignored symlink (managed by home-manager) to the typings shipped in `Hammerspoon 2.app/Contents/Resources`. It's the most reliable API reference for the installed version; grep it before relying on an `hs.*` API or the online docs.

## Commands

Package manager is npm.

- `npm run build`: clean and compile once (`tsconfig.build.json`)
- `npm run check-types`: type-check without writing `compiled/` (`tsc --noEmit`)
- `npm run watch`: compile on save (each rebuild reloads Hammerspoon once). Restart it after changing the `watch` script; a running watcher keeps the command it started with
- `npm run test`: run the Vitest tests once (`vitest run`)
- `npm run test:watch`: run Vitest in watch mode
- `npm run lint`: run ESLint on the project; `npm run lint -- --fix` applies fixes
- `npm run gen-schema`: regenerate `twm.schema.json` from the JSON config's types. Run it after changing `src/twm/config/json.ts` or a type it uses: a test compares the generated schema with the file, so `npm run test` fails until it's regenerated
- `npm run format`: format everything with Prettier (defaults, no config file). It skips gitignored files and `package-lock.json` (listed in `.prettierignore`)

Two TypeScript versions are installed: `tsc` is TypeScript 7 (the native compiler, aliased as `@typescript/native`) and does the build, while the `typescript` package is TypeScript 6 (`tsc6`) and exists so typescript-eslint has a JS API to load.

Tests use Vitest with no config file: `*.test.ts` files live next to the code they test, under `src/`, and import `describe`, `it` and `expect` from `"vitest"` (no globals). They run in Node, so they can only cover code that doesn't use `hs`.

## Before committing

Nothing runs automatically on commit. Before committing, run:

1. `npm run check-types`
2. `npm run test`
3. `npm run lint` (`npm run lint -- --fix` applies fixes)
4. `npm run format`

Fix any type error, failing test or lint error before committing.

## Conventions

- Strict TypeScript with `noUnusedLocals`, `noUnusedParameters` and `noImplicitReturns`; the build fails on unused code. ESLint leaves unused variables to `tsc`.
- ESLint (`eslint.config.js`) uses typescript-eslint's `strictTypeChecked` and `stylisticTypeChecked` sets, `@stylistic`, and `eslint-config-prettier` so it doesn't fight Prettier. On top of those it enforces:
  - explicit types on exported functions' parameters and return values (`explicit-module-boundary-types`)
  - double quotes, allowing single quotes or template literals only to avoid escaping
  - object shorthand
  - sorted imports and exports (`simple-import-sort`)
- ESLint ignores `compiled/`, `Spoons/` and `hammerspoon.d.ts`.
- `lib` is ES2025 only, with no DOM: use `hs.timer` rather than `setTimeout`.
- Modifier sets `MEH` (⌃⌥⇧) and `HYPER` (⌃⌥⇧⌘) come from `src/constants.ts`.
- `src/config.ts` is split into sections with banner comments (`// ---…--- //`); keep that style.
- TWM code goes in `src/twm/`. Its `engine/` and `config/` folders must not use `hs` at runtime, so they stay testable in Node. An ESLint `no-restricted-globals` rule enforces this. Code that uses `hs` goes in `adapters/` (the window driver, the native Spaces backend, window events, the mouse, hotkeys and the spaces menu bar item) or `index.ts`, which connects it all; keep decisions out of these and in `engine/`, where the tests can reach them. The virtual Spaces backend only needs the window driver, so it's in `engine/` (`virtual-spaces.ts`), and `index.ts` gives it the real screens. Type-only references to `HS*` types are fine, since types are erased. Types shared by both folders are in `src/twm/engine/types.ts`: `config/` imports from `engine/`, and `engine/` only imports types from `config/`.
- The TWM saves its state under `twm.state.v1` in `hs.userdefaults`, and the next reload reads what the running code saved. So changing the shape of `TwmState` or `SpaceState` (in `src/twm/engine/`) means changing the version in the key, in `src/twm/adapters/store.ts`, and the shape check in `src/twm/engine/saved-state.ts`.
- Test names read as a sentence after `it`: `it("builds plain nodes")`, not `it("build plain nodes")` or `it("defineConfig returns its input")`.

## Workflow

Stop after each task and let the user review. Commit only when asked.

Before starting an item from Future work in `docs/twm.md`, check that section for open questions about it and ask them first.

Keep `docs/twm.md` in step with the code: a change that alters behavior, a decision, the config or the code map updates the doc in the same commit, and a finished Future work item moves into the sections that describe it (and History, if it's a big one). Record measured macOS or Hammerspoon behavior under Platform facts, with the version it was seen on.
