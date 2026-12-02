# Plan: move electron-chrome-extensions into the repo

Status: open. Approved and paused before any work: nothing has moved yet, and the library still runs from npm with `patches/electron-chrome-extensions@4.10.0.patch` and `patches/electron-chrome-web-store@0.13.0.patch`.

## Why

The in-app browser's whole extension runtime is `electron-chrome-extensions` 4.10.0 and its sibling `electron-chrome-web-store` 0.13.0 (samuelmaddock/electron-browser-shell, MIT). The app's fixes to it have grown into a patch of about 2,000 lines against the built `dist/`, where every change to main's code lands twice (ESM and CJS) and nothing can be tested beside it. A broken extension runtime can break the app itself, as native helpers leaking by the thousand did ([password-manager-extensions](../findings/password-manager-extensions.md)), so it should be source this repo owns, reads and tests.

## Shape

Two workspace packages, `packages/electron-chrome-extensions` and `packages/electron-chrome-web-store`, keeping their package names so the app's imports (`electron-chrome-extensions`, `electron-chrome-extensions/browser-action`, `electron-chrome-web-store`) stay as they are. Upstream's `LICENSE` stays in each, and each README says which upstream commit it came from.

## Steps

1. Copy `src/` (and `spec/` for reference) from the 4.10.0 release commit, which `agent-reference get electron-chrome-extensions` checks out; the web store is in the same repository's `packages/electron-chrome-web-store`.
2. Port the dist patch to the TypeScript source, one area at a time: native messaging (`browser/api/lib/native-messaging-host.ts`, `browser/api/runtime.ts`), the preload's events (`renderer/index.ts`, `renderer/event.ts`), the router, browser action, tabs, windows and the store. The web store patch is two origin checks (`location.origin`, `senderFrame.origin`).
3. Build what has to be a file. Main bundles monorepo packages from source (`mainExternalizeExclude` in `apps/studio/electron.vite.config.ts`), and the app's preload bundles `browser-action`, but the two session preloads (`chrome-extension-api.preload.js`, `chrome-web-store.preload.js`) are loaded by path. The web store finds its own through `createRequire(...).resolve('electron-chrome-web-store/preload')`, so either build them beside main and pass the path, or build them in the package before Studio's build.
4. Drop both entries from `patchedDependencies` in `pnpm-workspace.yaml` and the npm versions from `apps/studio/package.json`; point `agent-reference.json`'s entry at the in-repo source or drop it.
5. `pnpm --filter @instrument-org/studio check:extension-runtime` passes as it does today, as do `extension-tab-events.test.ts` and the in-app browser's extension tests. Then check 1Password in a packaged build.
6. Fix, in source with a check each, what [password-manager-extensions](../findings/password-manager-extensions.md) lists as still differing from Chromium: tab and window close order with `isWindowClosing`, ports using `chrome.events`' own semantics and `runtime.lastError` on a host-side close, and event filters.

## Not in scope

Merging back upstream, and the library's own spec runner (mocha), which can be replaced by checks in this repo's style as each area is touched.
