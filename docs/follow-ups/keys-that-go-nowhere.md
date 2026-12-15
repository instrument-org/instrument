# Keys that go nowhere

**Status:** open · **Check after:** 2027-01-05, or the next report of keys that stop working · **Last checked:** 2026-12-15

## What we're waiting to learn

How often a person presses a key in the app window and nothing takes it, and what they pressed just before. A page on screen lost the keyboard for good after a button press in the window when the page's blur reached the window after the frame following the click, which only a busy window shows (`keyboard-home.ts`). That race is fixed; this asks whether the keyboard ends up nowhere in other ways too.

## The signal

In the main log, under `BrowserViewManager`:

- `key went nowhere key=… held=… pageOnScreen=… lastPress=… pressAgo=…` (warn): a key the window heard with the keyboard on its body (`held=body`), in a part out of sight (`hidden`), or on a page's element whose guest had let go of it (`page`), after every handler of the window's let it pass. Told once each time the keyboard ends up nowhere, and at most once every 30 seconds (`keys-nowhere.ts`). `key` is a named key (`ArrowRight`, `Escape`, `Enter`) or `typing`, never the character typed; chords with Command or Control are not told. `lastPress` is the role or tag of the window's last press, and `pressAgo` how long before it was.

Read each beside the `page keyboard left` and `page keyboard taken` lines before it.

## Where to look

The main log of a person's installed build that has run for a few weeks, and the logs a problem report attaches.

## What each answer means

- **`held=body pageOnScreen=true` with `lastPress=button` a few seconds before, and `page keyboard left` with no `taken` after it:** a press in the window took the keyboard from the page and nothing gave it back. Find which press and why `keyboard-home.ts`'s click check did not send it home.
- **`held=hidden`:** the keyboard stayed in a part put out of sight. Find what hid it without `inert` or `hidden`, which `keyboard-home.ts` watches.
- **`held=page`:** a key reached the window while its document still named a page as focused. The page's blur never came; look at what the guest did around `page keyboard left`.
- **`held=body` after a press on the window's own words (`lastPress=div`, `p`, `span`):** a person let go of the keyboard on purpose, and an arrow or space there may scroll what they pressed. Noise; if it is most lines, tell it apart by the press.
- **Few lines, all noise, by the date:** close as not recurring and take the line out.
