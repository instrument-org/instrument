# Plan: move electron-chrome-extensions into the repo

Status: done. The app runs both libraries from `packages/` (`212f8fa9b2`, `041df1ad93`, `36aff3c04c`), in packaged releases since 3.0.10, and the npm releases and their patches are gone. Step 6 was not built: the differences from Chromium it names stay listed in [password-manager-extensions.md](../findings/password-manager-extensions.md), to fix when an extension needs one. So does the check still owed, 1Password's unlock and fill in a packaged build.

## Why

The in-app browser's whole extension runtime is `electron-chrome-extensions` 4.10.0 and its sibling `electron-chrome-web-store` 0.13.0 (samuelmaddock/electron-browser-shell, MIT). The app's fixes to it have grown into a patch of about 2,000 lines against the built `dist/`, where every change to main's code lands twice (ESM and CJS) and nothing can be tested beside it. A broken extension runtime can break the app itself, as native helpers leaking by the thousand did ([password-manager-extensions](../findings/password-manager-extensions.md)), so it should be source this repo owns, reads and tests.

## Shape

Two workspace packages, `packages/electron-chrome-extensions` and `packages/electron-chrome-web-store`, keeping their package names so the app's imports (`electron-chrome-extensions`, `electron-chrome-extensions/browser-action`, `electron-chrome-web-store`) stay as they are. Upstream's `LICENSE` stays in each, and each README says which upstream commit it came from.

## Steps

1. Done. Copy `src/` (and `spec/` for reference) from the 4.10.0 release commit, which `agent-reference get electron-chrome-extensions` checks out; the web store is in the same repository's `packages/electron-chrome-web-store`.
2. Done. Port the dist patch to the TypeScript source, one area at a time: native messaging (`browser/api/lib/native-messaging-host.ts`, `browser/api/runtime.ts`), the preload's events (`renderer/index.ts`, `renderer/event.ts`), the router, browser action, tabs, windows and the store. The web store patch is two origin checks (`location.origin`, `senderFrame.origin`).
3. Done. Build what has to be a file. Each package builds its `dist/` as the npm release laid it out (esbuild for the CommonJS, ESM and preload files, tsc for the declarations), on `pnpm install` and before turbo's `check:types`, `check:lint` and `test:ci`. Both stay `dependencies` of the app, which electron-vite keeps external in main and the preload, so they load from `node_modules` as the npm releases did, and each library finds its session preload (`chrome-extension-api.preload.js`, `chrome-web-store.preload.js`) through `createRequire(...).resolve('<name>/preload')` inside its own `dist/`. electron-builder copies linked workspace dependencies into `app.asar`; `src/`, `spec/` and `script/` are left out.
4. Done. Drop both entries from `patchedDependencies` in `pnpm-workspace.yaml` and the npm versions from `apps/studio/package.json`; `agent-reference.json`'s entry stays on upstream at the release commit, for taking upstream changes.
5. Done but for the last check. `pnpm --filter @instrument-org/studio check:extension-runtime` passes as it does today, as do `extension-tab-events.test.ts` and the in-app browser's extension tests. Then check 1Password in a packaged build.
6. Fix, in source with a check each, what [password-manager-extensions](../findings/password-manager-extensions.md) lists as still differing from Chromium: tab and window close order with `isWindowClosing`, ports using `chrome.events`' own semantics and `runtime.lastError` on a host-side close, and event filters.

## Taking upstream changes

Each package's README names the upstream commit its source came from. To take a newer release:

1. In an upstream checkout (`agent-reference get electron-chrome-extensions`, with the entry's version and `ref` moved to the new release), diff `packages/electron-chrome-extensions` and `packages/electron-chrome-web-store` from the recorded commit to the new release's tag.
2. Apply that diff to the in-repo `src/` (the source is kept in upstream's formatting so it applies), resolving conflicts with the app's changes by reading both sides against Chromium.
3. Update the package's `version`, the README's commit and `agent-reference.json`'s entry, run `pnpm install`, then `pnpm --filter @instrument-org/studio check:extension-runtime`, the extension tests and the type check.

## Not in scope

Merging back upstream, and the library's own spec runner (mocha), which can be replaced by checks in this repo's style as each area is touched.
