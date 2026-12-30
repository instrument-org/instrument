# Presses that do nothing

**Status:** open · **Check after:** 2027-01-26, or the next report of a part of the window that stops taking clicks · **Last checked:** never

## What we're waiting to learn

Why part of the app window sometimes stops answering the mouse while the keyboard still works, then recovers by itself. One person's whole sidebar lost hover and clicks for over a minute (`feedback:p7dkszhoizao`, 3.1.17). The main process kept time throughout, and nothing in the log said where the presses went.

## The signal

In the main log, scope `presses`, macOS only:

`press did nothing heard=… offBy=… at=<x>,<y> view=… front=… on=…` (warn), at most once every 5 seconds a window. macOS gave the app a press of the main button, and half a second later the window either had not heard one there although a control is under it, or had heard it with presses turned off for the whole window ([`missed-presses.ts`](../../apps/studio/src/client/lib/missed-presses.ts)).

- `heard`: whether the press reached the window's document.
- `offBy`: `held` is a tab drag's hold (`data-tab-held`), `leftover` a modal layer's lock on the body with no menu or dialog open, `nothing` neither.
- `at`: from the window's top left, in the window's own px.
- `view`: the class of the macOS view under the press.
- `front`: whether the window had the keyboard before the press.
- `on`: the control by role or tag and the app's own `data-` attributes, never its words.

A press on a web page, on empty ground, or that only brought the window forward (`wake-only-areas.ts`) is left out.

## Where to look

The main log a problem report attaches, and installed macOS builds that have run for a few weeks.

## What each answer means

- **`heard=false offBy=nothing` on several controls close together:** something outside the document took them. With `view=NativeWidgetMacNSWindowTitledFrame`, the window's frame, a window drag area lies over them; see [the finding](../findings/a-drag-area-under-a-screen-still-takes-the-press.md) for how to see what Electron has. With `RenderWidgetHostViewCocoa`, Chromium's own view, its hit testing sent them to another page.
- **`offBy=held`:** a drag ended without letting go of its hold. Find the ending `drag/session.ts` does not hear.
- **`offBy=leftover`:** a menu or dialog went without taking its lock off the body. Find which closed last.
- **One line now and then, `front=false`:** the click that brought the window forward. Noise.
- **A report like this one with no line:** macOS never gave the app the press, so look outside the app.
- **No lines and no reports by the date:** close as not recurring and take the line out.
