# What actually marks a Studio renderer hidden, and what does not

**Status:** resolved: guidance for anything gating work on `document.hidden`. Recorded 2026-08-06. Checked 2026-10-02: the guidance holds, but the files cited moved or went with the 1.x window: the window created `show: false` is now `electron-main/windows/app-window.ts`, and the projects route and `use-clear-task-indicator-on-view.ts` no longer exist; `updated-toast.tsx`, `lib/relative-time.ts` and `lib/live-file.ts` are the renderer's current `visibilitychange` listeners.

## Symptom

A relative-timestamp component paused its timers on `visibilitychange` → hidden and rebuilt them on the paired `visible`. Reading the comment in `routes/_app/projects/$id/index.tsx` — "Electron does not fire [visibilitychange] when the OS window regains focus (the view is never marked hidden)" — that looked like a broken event pair worth defending against, and it grew a `window.focus` fallback and a 60s watchdog poll to guarantee the pause could always be undone.

The premise was wrong, and the machinery guarded a failure mode that cannot happen.

## What drives visibility

Electron marks the web contents hidden from exactly two overrides in `shell/browser/api/electron_api_browser_window.cc`:

```cpp
void BrowserWindow::OnWindowShow() {
  if (!web_contents_shown_) { web_contents()->WasShown(); web_contents_shown_ = true; }
  BaseWindow::OnWindowShow();
}
void BrowserWindow::OnWindowHide() {
  web_contents()->WasOccluded();
  web_contents_shown_ = false;
  BaseWindow::OnWindowHide();
}
```

On macOS both sides are reached from one `NSWindowDelegate` callback in `shell/browser/ui/cocoa/electron_ns_window_delegate.mm`, as a single if/else on the occlusion flag:

```objc
- (void)windowDidChangeOcclusionState:(NSNotification*)notification {
  ...
  if (window.occlusionState & NSWindowOcclusionStateVisible) { shell_->NotifyWindowShow(); }
  else { shell_->NotifyWindowHide(); }
}
```

So hide and show are **the same code path taking opposite branches**. On macOS there is no arrangement where the hidden edge is delivered and the visible edge is dropped (Windows has one, in the last section), which is what the watchdog was insuring against.

Three consequences that are easy to get backwards:

- **Losing OS focus does not mark the view hidden.** No `visibilitychange` fires at all for focus changes — not a missed event, a transition that never happens. Code that wants "the user came back to the app" must listen to `window` `focus`; that is the whole reason the projects route pairs the two, and it is not evidence about hide/show.
- **`BrowserWindow` does not override `OnWindowMinimize` / `OnWindowRestore`.** Those only emit their JS events. Minimizing reaches visibility indirectly, through the platform's own occlusion or hide notification, not through a minimize handler.
- **The main window is created `show: false`** (`electron-main/windows/main/index.ts`), so the renderer's first paints run with `document.hidden` true and the first `visibilitychange` a module sees may be its *initial* transition to visible. Anything that only starts working on a visibility event will not have started during boot.

## Guidance

- Trust `visibilitychange` for hide/show. Everything in the renderer that gates on visibility does exactly this and nothing more: `components/updated-toast.tsx`, `hooks/use-clear-task-indicator-on-view.ts`. Add `window` `focus` alongside it **only** when you need focus-return, which visibility genuinely never reports.
- Do not hand-roll a pause for background work. `backgroundThrottling` is left at its default for the main window, so Chromium already clamps a hidden window's timers. A hand-rolled pause saves little on top of that and converts a self-correcting situation into one that depends on an event to undo it.
- Do prefer a resync on return. Throttling means the wall clock can move much further than the last tick observed, so re-reading it when the window comes back is what keeps the first frame current. That is a read, not a state machine, and it cannot wedge.
- No watchdog polls. There are none in the renderer, and this is not the case that earns the first.

## A window stuck hidden on Windows

On Windows the visible edge can be missed. A window shown with `show()` while Windows won't give the app the front (another app was clicked during the launch, or the launch was not started by a person) comes up behind the other app's window. It still gets `WM_ACTIVATE 1`, so Electron fires `focus` and `isFocused()` is true. When it later comes in front, only `WM_NCACTIVATE 1` arrives: Electron fires no `focus`, Chromium's occlusion tracker does not look again, and the page stays `hidden` with `document.hasFocus()` true. The person sees a blank window that clicking does not fix; minimizing it, or switching away and back, does.

It happens in bare Electron 46.0.0-beta.7 on Windows 11 with none of our code, on every launch behind a maximized window when `show()` comes before the page loads, as the early window's does.

`windows/draw-once-in-front.ts` listens for that `WM_NCACTIVATE` on a window already counted as focused and turns the window off and on, which makes the tracker look again. What else was tried there:

- `showInactive()` in place of `show()` recovers by itself, but never takes the front on a launch that may. Following it with `focus()` brings the bug back.
- Calling `showInactive()` again on the stuck window draws it, but the page then stays `visible` while covered, so a chat behind another app would be marked read.
- Turning off Chromium's `CalculateNativeWinOcclusion`, as VS Code does, avoids it and has that same cost for every window.
- `invalidate()`, `moveTop()`, `blur()`, an opacity change and an always-on-top change do nothing.
