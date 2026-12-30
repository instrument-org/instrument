/**
 * Loaded only by the `browser` project (see `vitest.config.ts`). It shares no
 * setup with the other two: the node setup mocks `electron` and reads a dotenv
 * file, neither of which means anything inside a browser.
 *
 * The stylesheet is part of that. A measured test that renders without the
 * app's CSS is measuring a different app, and every test in this project is a
 * measured one. Loading it here rather than per file also means one Tailwind
 * compile for the whole run.
 */
import "@/client/styles/globals.css";
import { resetStudioModals } from "@/client/atoms/studio-modal";
import { installFocusRing } from "@/client/lib/focus-ring";
import { clearKeptState } from "@/client/lib/kept-state";
import { watchScrollFades } from "@/client/lib/scroll-fades";
import { watchOpenOverlays } from "@/client/lib/window-drag-overlays";
import { afterEach, beforeAll, vi } from "vitest";
import { commands } from "vitest/browser";

import { installWindowStubs } from "./window-stubs";

// The window's client for main alone is a part of its one client, so a test
// that stands in for `rpcClient` stands in for it too.
vi.mock("@/client/rpc/main-client", async () => ({
  mainClient: (await import("@/client/rpc/client")).rpcClient,
}));

declare module "vitest/browser" {
  interface BrowserCommands {
    waitForTestFrame: () => Promise<void>;
  }
}

// Each file's first command would otherwise race Playwright to learn of the
// file's frame (`commands/wait-for-test-frame.ts`).
beforeAll(() => commands.waitForTestFrame());

// `vitest-browser-react` registers its own `beforeEach(cleanup)`, so unmounting
// is already handled. The app-wide modal slot is not: it lives on the default
// store, which no unmount reaches, so a test that opened a modal would leave it
// open for the next one.
afterEach(resetStudioModals);

// The stylesheet's window drag rule reads an attribute the app keeps on the
// root, so the measured app keeps it here too.
watchOpenOverlays();

// The scroll fades draw only on scrollers the app marks as overflowing.
watchScrollFades();

// Rings show only once the keyboard moves (`focus-ring.ts`), and a test's
// Tab is the window's. Each test starts as a window does, with none showing.
installFocusRing();
afterEach(() => {
  document.documentElement.removeAttribute("data-keyboard-nav");
});

// Persisted atoms outlive more than that. What the windows keep (`keptAtom`)
// is one module's memory here, and a plain `atomWithStorage` writes through to
// `localStorage`, which every file in this project shares -- same origin, and
// isolating a file into its own iframe does not give it its own storage. An
// atom read on init then reads whatever the last test left, so a test that
// sets the sidebar's width hands the next one a window laid out around it:
// a placement test failing in a file that never mentions the sidebar,
// depending on what ran before it.
afterEach(() => {
  clearKeptState();
  localStorage.clear();
});

installWindowStubs();

// A real browser runs the transitions and keyframes the app declares, and a
// measurement taken while one is mid-flight is a measurement of a frame nobody
// asked about. Both are cut to zero rather than disabled, so anything waiting
// on `transitionend` still gets its event.
//
// This covers CSS only. Animation driven from JavaScript -- the scroller's
// spring, anything stepping a value per frame -- runs at full length, and a
// test that depends on where it lands has to wait for it.
//
// The corollary is worth knowing before writing an assertion: a CSS reveal is
// instantaneous here, so anything fading in reads as fully opaque from its
// first frame and no test can observe the fade. Assert on whatever the fade is
// keeping in step with instead -- a timer, a state flag, `pointer-events` --
// rather than on opacity, which will agree with you whatever the code does.
const style = document.createElement("style");
style.textContent = `*, *::before, *::after {
  animation-delay: 0s !important;
  animation-duration: 0s !important;
  transition-delay: 0s !important;
  transition-duration: 0s !important;
}`;
document.head.append(style);
