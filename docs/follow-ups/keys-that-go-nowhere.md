# Keys that go nowhere

**Status:** open · **Check after:** 2027-01-05, or the next report of keys that stop working · **Last checked:** 2026-12-15

## What we're waiting to learn

How often a person presses a key in the app window and nothing takes it, and what they pressed just before; and which Command or Control chords people press that the app has nothing for. A page on screen lost the keyboard for good after a button press in the window when the page's blur reached the window after the frame following the click, which only a busy window shows (`keyboard-home.ts`). That race is fixed; this asks whether the keyboard ends up nowhere in other ways too.

## The signal

In the main log, under `BrowserViewManager`:

- `key went nowhere key=… held=… pageOnScreen=… lastPress=… pressAgo=…` (warn): a key the window heard with the keyboard on its body (`held=body`), in a part out of sight (`hidden`), or on a page's element whose guest had let go of it (`page`), after every handler of the window's let it pass. Told once each time the keyboard ends up nowhere, and at most once every 30 seconds (`keys-nowhere.ts`). `key` is a named key (`ArrowRight`, `Escape`, `Enter`) or `typing`, never the character typed; chords with Command or Control go to the line below. `lastPress` is the role or tag of the window's last press, and `pressAgo` how long before it was.

- `shortcut did nothing chord=… held=… menu=…` (warn): a Command or Control chord the window let through with the keyboard off any text field, which no item of the app menu could answer either: `menu=none` when no item has the chord, `disabled` when only one that can't run does (Back with nothing to go back to). At most once every 30 seconds. A chord typed into a field is never told, nor Control with Alt off a Mac, which types a character. `held` is the role or tag that had the keyboard. If an Electron upgrade stops giving the chords of the menu's role items (Copy, Undo), main logs `shortcut log off` once as an error and tells no more, rather than log every Copy as doing nothing.

Read each beside the `page keyboard left` and `page keyboard taken` lines before it.

## Where to look

The main log of a person's installed build that has run for a few weeks, and the logs a problem report attaches.

## What each answer means

- **`held=body pageOnScreen=true` with `lastPress=button` a few seconds before, and `page keyboard left` with no `taken` after it:** a press in the window took the keyboard from the page and nothing gave it back. Find which press and why `keyboard-home.ts`'s click check did not send it home.
- **`held=hidden`:** the keyboard stayed in a part put out of sight. Find what hid it without `inert` or `hidden`, which `keyboard-home.ts` watches.
- **`held=page`:** a key reached the window while its document still named a page as focused. The page's blur never came; look at what the guest did around `page keyboard left`.
- **`held=body` after a press on the window's own words (`lastPress=div`, `p`, `span`):** a person let go of the keyboard on purpose, and an arrow or space there may scroll what they pressed. Noise; if it is most lines, tell it apart by the press.
- **The same `shortcut did nothing` chord, `menu=none`, from several people:** a chord people expect from other apps. Decide whether the app should answer it.
- **`chord=Shift+Meta+]` or `Shift+Meta+[` with `menu=none`, or `chord=Meta+=` with `menu=disabled`, in a log from 3.1.20, 3.2.0-alpha.8 or earlier:** false. Hidden rows of the menu answered them (next tab, previous tab, zoom in). The log compared `]` with the `}` the row's chord asks for, and took a hidden row for one that can't run.
- **`menu=disabled` on one chord, often:** people press it where the item is dimmed; look at whether it should work there.
- **`shortcut did nothing` on Control letters on a Mac, alone:** noise from people's own habits; take Control on a Mac out of the line if it is most of them.
- **Few lines, all noise, by the date:** close as not recurring and take the line out.
