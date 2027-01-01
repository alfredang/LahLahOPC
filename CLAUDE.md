# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

**LahLah OPC for Windows and Mac** (Electron, React, TypeScript), repository `alfredang/lahlahopc` (named `lahlahopc_windows`
until 30 Dec 2026). It is the app learners download. Its twin is `alfredang/tialahlahopc` (local
`~/projects/tertiary/mobile/iOS/tialahlahopc`): the iPhone and iPad app and TIA LahLah OPC, the company's own native Mac
app, which is never published.

## The two apps must stay in sync (owner's rule, 30 Dec 2026)

`lahlahopc` (this repository) and `tialahlahopc` are one product in two codebases. **Every new feature and every fix is
shared across the two apps.**

- Write the feature once in `docs/WORKFORCE-SPEC.md`, then build it in both. The spec file is byte-identical in the two
  repositories: check with `cmp`.
- Before calling a change done, look at the same place in the other app and make the change there too. If the other app
  does not have that part, say so plainly in the notes and to the owner.
- Release both together, and update the versions in both READMEs, both repository descriptions and the TMS software entry.
- Company-only customizations of TIA LahLah OPC are not brought here.

## Commands

```bash
npm run typecheck        # tsc
npm test                 # unit tests (vitest); one file: npx vitest run tests/<name>.test.ts
npm run e2e              # builds, then drives the real app (tests/e2e.mjs, tests/e2e-subscriptions.mjs, tests/e2e-files.mjs, tests/e2e-outputs.mjs, tests/e2e-sources.mjs);
                         # LAHLAH_OPC_QUIET=1 keeps the test windows invisible: use it, the owner works on this Mac
npm start                # build and open the app
npm run dist:mac         # signed, notarised release/LahLah-OPC.dmg (about 30 minutes, on the signing Mac)
```

## Release

1. Bump `version` in `package.json` and `package-lock.json`, add the section to `CHANGELOG.md`, and put the version beside
   each download in `README.md`.
2. Push `main`, then `git tag vX.Y.Z && git push origin vX.Y.Z`: the workflow `.github/workflows/release.yml` builds
   `LahLah-OPC-Setup.exe` and `latest.yml` on Windows and makes the release, **not marked latest**.
3. On the signing Mac: `npm ci && npm run dist:mac`, then
   `gh release upload vX.Y.Z release/LahLah-OPC.dmg release/LahLah-OPC.zip release/latest-mac.yml -R alfredang/lahlahopc`.
4. Only then `gh release edit vX.Y.Z --latest`. Installed apps update themselves from the latest release (spec section 45,
   `electron/updater.ts`): Windows reads `latest.yml`, the Mac reads `latest-mac.yml` and fetches the zip. A latest release
   without all five files breaks a download link or the update on one system.
5. The release is done only when `releases/latest/download/` answers for `LahLah-OPC-Setup.exe`, `LahLah-OPC.dmg`,
   `latest.yml`, `latest-mac.yml` and `LahLah-OPC.zip`. Learners' links and the TMS point there.

## Layout

- `shared/workforce/`: pure logic used by both processes (the engine's rules, samples, skill library). Tests in `tests/`.
- `electron/`: the main process (the team file, runs, connectors, channels, subscriptions).
- Ontology intake (spec section 26): the app answers `lahlahopc://ontology/add?title=…&text=…&from=…`. The rules are
  `shared/workforce/ontologyIntake.ts`; `electron/main.ts` registers the scheme (`protocols` in `package.json` for the Mac,
  `setAsDefaultProtocolClient` in the installed app for Windows), takes the address from `open-url`, from `second-instance`
  and from the words of the first start, and asks with the system's own dialog. This app keeps no token, so it verifies no
  key and **always asks**; only Add saves (`WorkforceHost.intake`). It does not open the Company Ontology page afterwards.
  TIA LahLah OPC claims the same scheme: with both on one Mac, macOS gives the address to one of them.
- Connectors of the owner's AI accounts (spec section 52): the rules are in `shared/workforce/accounts.ts` (which door a
  connector uses, which tools only read), the lists come from `claude mcp list` and `codex app-server` in
  `electron/subscriptionRunner.ts`. A Claude run with account connectors needs the `user` setting source (that is where
  Claude Code loads them), so hooks are switched off by a settings file and every other server is disallowed by name.
  Through ChatGPT an agent can only read: Codex refuses a change when nobody can be asked. The stand-ins in
  `tests/fakeCli.mjs` answer both list commands; `tests/e2e-subscriptions.mjs` part 4b is the check.
- `src/`: the React pages. `src/platform.ts` holds the words that differ between Windows and Mac.
- API keys and tokens are encrypted with the system keychain (Electron safeStorage), never in the team file, an export, a log or this repository.
