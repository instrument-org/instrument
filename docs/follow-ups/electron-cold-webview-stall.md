# Whether Electron fixes a cold `<webview>` stalling another window

**Status:** open · **Check after:** 2027-01-15, or at the next Electron upgrade · **Last checked:** 2026-12-08

## What we're waiting to learn

electron/electron#56005 reports that on macOS, with GPU acceleration on, a `<webview>` loading its first page holds up frames in an unrelated window of the same app for over a second, on the Electron line Studio builds against and on a later nightly. Studio draws every page tab in a `<webview>`, so a stall of that kind would show as the window freezing briefly while a page tab opens cold. It has not been measured in Studio.

## The signal

- The issue closed with a fix, and the Electron release that carries it.
- The issue closed as a Chromium bug, with the Chromium issue it was moved to.
- Still open, or still waiting on a reproduction.

## Where to look

The issue on GitHub, and the release notes of the Electron line the app is on (`pnpm-workspace.yaml`).

## What each answer means

- **Fixed in a release:** take that Electron, and measure frames in the app window while a page tab opens cold, before and after.
- **Moved to Chromium:** note the Chromium issue here and follow that.
- **Still open:** measure it in Studio once, so the next check knows whether the app is affected at all, and move the date.

## Result

Not checked yet.
