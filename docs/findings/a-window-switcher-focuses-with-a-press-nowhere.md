# A window switcher focuses a window with a press that is nowhere

**Status:** handled in the Mac module (`addon.m`), checked by `mac-presses.test.ts`.

3.1.19 quit whole when some window switchers brought it forward. Its new watch on presses wrote each one's place as JSON, the place was NaN, and `NSJSONSerialization` raises an exception on NaN rather than returning an error. Raised in a block on the main queue, that ends the app.

## Why

macOS has no public call that gives one window of another app the keyboard, so window tools post the app a made-up press and release of the main button on that window (`SLPSPostEventRecordTo`), placed where it can hit nothing. The app receives an ordinary `NSEventTypeLeftMouseDown`. Where it is placed differs:

- NaN: [AutoRaise](https://github.com/sbmpost/AutoRaise/blob/master/AutoRaise.mm) fills the location with `0xff` bytes where it is built to give focus, and so does Cua Driver, which our test hosts use.
- A finite place far off the window: [yabai](https://github.com/asmvik/yabai/blob/master/src/window_manager.c) (`window_manager_make_key_window`) and [AltTab](https://github.com/lwouis/alt-tab-macos/blob/master/src/macos/api-wrappers/WindowFocusEvent.swift), at 300,000 by 300,000. JSON carries those, so they did not end 3.1.19.

## What holds

- A monitor or override that reads a mouse event's location takes any value, NaN included. `watchPresses` leaves out a press that is not on its window.
- Everything the module writes as JSON goes through `jsonText`, which checks `isValidJSONObject:` first.
- Clicks sent by CDP or by `click` in Cua Driver never bring this up. `desk.mjs <host> bring_to_front pid=<pid>` does, and belongs in the check of anything that watches AppKit events.
