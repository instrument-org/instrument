# CDP keyboard input goes to the focused widget, not the target you sent it on

**Status:** fixed for typing: text and keys go to the guest itself, or to a cross-origin frame on its own session, without taking the window's focus (`keyboard-without-focus.ts`); every chord with Control, Alt or Meta goes without focus too, the key to the guest and, for the macOS Command chords the guest does nothing with (select all, undo, redo, moves and deletes to a line's or the document's edge), the command run in the page; IME and a few edge cases still reclaim focus. From agent-browser 0.45.0 a chord presses its modifiers as keys of their own around it, so the modifiers on their own are carried too, keeping `press Shift+Enter`, `Shift+Tab` and `press Meta+a` off the window's focus. An agent's click hands focus back as soon as its press lands, under focus emulation. A chord that names the editing command it stands for, as agent-browser sends select all from 0.45.1, goes without focus as well. Last updated 2026-12-17.

## Symptom

An agent driving the in-app browser sent a multi-line block of text with `agent-browser keyboard inserttext` and `agent-browser keyboard type`. The text was never entered into the page. It went into Studio's own prompt input instead, and because the prompt editor submits on unmodified Enter, every newline in the payload submitted a message. A two-command sequence over a twenty-line document queued roughly forty-five messages.

This reads like a CDP target mix-up or an escape from the guest's web contents. It is neither. The commands were addressed to the correct target and dispatched on that target's own debugger the whole time.

## Root cause

Chromium routes keyboard input to **the widget holding keyboard focus in the WebContents focus tree**, not to the WebContents whose debugger carried the command. A `<webview>` guest is an inner WebContents of the Studio renderer, so guest and host share one focus tree. Whenever the host holds focus, keyboard input dispatched on the guest's debugger is delivered to the host renderer.

Measured against Electron 42.3.3 with a standalone two-element repro (a host `<input>` and a `<webview>` containing a `<textarea>`), input dispatched on the guest's debugger every time:

| Condition | guest `document.hasFocus()` | Input landed in |
| --- | --- | --- |
| guest focused | true | guest |
| host element focused | false | **host** |
| after `guest.webContents.focus()` | false | **host** |
| after renderer-side `webviewElement.focus()` | true | guest (no caret) |
| after a CDP click into the guest | true | guest |
| after page-level `.focus()` inside the guest | false | **host** |

Both `Input.insertText` and `Input.dispatchKeyEvent` behave identically. Mouse, scroll, and touch commands do not: they are routed by hit-testing against the target's own surface and reach the guest regardless of focus, which is why a CDP click is the one thing that reliably reclaims focus.

Three consequences worth keeping:

- `webContents.focus()` on a guest does not move keyboard focus. Only renderer-side DOM focus on the `<webview>` element does.
- A page-level `focus()` call inside the guest does not cross the process boundary, so an agent that focuses an element with `Runtime.evaluate` has a caret but no keyboard focus, and its next keystroke leaves the guest entirely.
- Restoring focus to a host element converts a working typing session into one that types into the app.

## Why the focus guard amplified it

The focus guard exists to stop a guest from pulling focus out of whatever the user is typing in, which is a real and frequently hit annoyance during agent navigation. Its mechanism is to keep host focus while agent CDP activity is driving a guest.

That is in direct conflict with the routing rule above: the guard wants host focus during agent activity, and CDP typing requires guest focus during agent activity, over one shared lever. The guard did not create the bug (any host focus at all is sufficient, including the user simply clicking their own chat box) but it made it deterministic and sticky. It bounced back the focus the agent's own click acquired, so the agent could never recover, and it re-focused the last host element the user touched, which aimed the payload at the prompt input.

## Current behavior

Typing for a guest that does not hold focus is sent to the guest rather than through the focus tree (`keyboard-without-focus.ts`, called from `dispatch-command.ts`):

- `Input.insertText` becomes `guest.webContents.insertText(text)`, which commits through the guest renderer's own input method: the commit CDP makes, addressed to the guest. The page sees trusted `beforeinput` and `input`, and line breaks arrive as one insertion leaves them.
- `Input.dispatchKeyEvent` becomes `guest.webContents.sendInputEvent` (keyDown, char, keyUp), translated from CDP's key fields into Electron's accelerator names. The page sees trusted `keydown`, `keypress`, `beforeinput`, `input` and `keyup`, the same sequence and the same values as CDP's for every key agent-browser's `press` sends (measured across a textarea, a form input, a contenteditable, ProseMirror and a React input), except that Electron also sets Shift on a capital letter or a shifted symbol.
- When the page's focus is in a cross-origin frame, the command goes out on that frame's own debugger session, where CDP input reaches the frame rather than the window's focus. Studio keeps each frame's session from the debugger's attach events (`entry.frameSessions`) and finds the frame through `DOM.describeNode` on the focused owner element.

Before any of that, the window's renderer is asked whether the guest holds focus (its focused element is the guest's `<webview>`, whether or not the window is in front) and a probe key sent the same way has to land in the guest, rather than asking the page, since a page under focus emulation always answers yes and one can redefine `document.hasFocus`. A check in an isolated world then finds where the page's focus is (through open shadow roots and same-origin frames) and listens for the events the page fires: text that fired no `input` falls back, text the page was too busy to report on is taken to have landed rather than sent twice, and a key answers once the page has handled its last event, as CDP's own answer does. Measured in the running app with the person typing into the chat box throughout, an agent filled a name, an email, a React-controlled input, a multi-line textarea, a ProseMirror note and two card fields in a cross-origin frame, then pressed Tab and Enter to send the form; every value arrived, and the person's sentence, focus and caret stayed whole.

A guest that already holds focus is typed into through its debugger. What the routes above cannot carry reclaims focus first: in the page's own frames, keys outside the US layout table; IME composition; a field in a cross-origin frame with no debugger session of its own (one in the page's own process, same site and another origin, or one agent-browser has not attached); and a commit the page fired no input event for. The main process asks the renderer (`browser.focus-guest`) to put DOM focus on the `<webview>` element, polls until the window's renderer agrees and a probe key lands in the guest (the renderer alone can be wrong: [focusing a page while another has the keyboard](focusing-a-page-while-another-has-the-keyboard.md)), then sends the command through the debugger, and refuses with an error telling the agent to click the field first when the guest never takes focus. `focus-guard.ts` lets keyboard commands take focus and hands it back to the host once the tab has been quiet for the settle tail. Each command that takes focus is logged with its reason, and each tab logs how much it was typed into without focus once its typing goes quiet.

## What this does not fix

A click takes the caret for as long as it takes the window to hand it back. A pointer press focuses the guest's WebContents in the browser process, whether it comes through CDP or `webContents.sendInputEvent` (measured 2026-11-15, Electron 45.2.3), so no route avoids the transfer itself. The focus guard bounces it the moment the press acknowledges (`bouncesGuestFocus` includes `Input.dispatchMouseEvent`), and a key the person types in that round trip still goes to the page. Until 2026-11-15 focus came back only after the tab went quiet for the settle tail, and four chats clicking in background tabs every second or two took the person's message box often enough to drop every fourth character.

Handing focus back at once used to close the menu the click opened, since the page saw a blur. Under CDP focus emulation (`Emulation.setFocusEmulationEnabled`), which the manager turns on for every guest an agent drives, it does not: in the 2026-11-15 rig, press, renderer-side refocus of the host's input, then release fired `mousedown` and `click`, left the menu open and the page's `document.hasFocus()` true, gave the clicked field the caret for `webContents.insertText` and `sendInputEvent` keys, landed a click in a cross-origin frame, and the person's next key went to the host every time. Without emulation the same sequence fired `blur` and closed the menu. `webContents.focus()` on the host from the main process does not hand focus back; only DOM focus in the renderer does.

Typing (`fill`, `type`, `press`, `keyboard`) takes it only for what the routes above cannot carry.

The reclaim lands text for a cross-origin frame in the wrong place. When agent-browser focuses a field inside such a frame while the guest does not hold focus, the page's `activeElement` becomes the frame's owner, but the renderer-side `webview.focus()` hands focus back to the main frame's last focused element, so the text lands there. Measured: a card number meant for a cross-origin iframe went into the page's note editor. The frame session route above avoids the reclaim for every frame agent-browser can address, since it addresses a frame's elements only after attaching to it.

`webContents.insertText` crashes the guest's renderer (exit 11) when the page's focus is inside a cross-origin frame, and on a freshly loaded page where nothing has been focused yet: Electron's `InsertText` (`shell/renderer/api/electron_api_web_frame.cc`) calls the frame widget's active input method controller without checking it for null. The isolated-world check never calls it without an editable element focused in a frame it can reach. Keys sent with `sendInputEvent` to such a page do not crash it.

A frame's focus reaches the page's `activeElement` through the browser process, so a focus agent-browser gives an element in a cross-origin frame and the typing right behind it race in principle. Every measured run saw the owner focused by the time the check ran. The check and the commit are also two calls into the renderer, so a page script that moved focus into such a frame between them would reach the crash above; no measured page did.

## Routes that need no focus, measured

A standalone Electron 45.2.3 rig, 2026-11-12: a never-shown window whose host `<input>` held DOM focus and a caret, a `<webview>` guest with a textarea, a form input, a contenteditable, a ProseMirror composer and a React controlled input, and the composer again in a cross-origin iframe (an OOPIF). The rig first reproduced the table above (CDP `Input.insertText` on the guest's debugger landed in the host input until a renderer-side `webview.focus()`). Each route below landed in the guest with no leak, and the host kept its focus, value and caret, checked by sending a key on the host's own debugger afterwards:

- **In-page `el.focus()` then `document.execCommand('insertText', false, text)`**, through `Runtime.evaluate` on the guest's debugger: lands in every fixture, React state included, at the caret an earlier CDP click left. It fires one trusted `input` event and no `beforeinput` or key events, so editors that listen only for `beforeinput` (Lexical, Slate) are untested. The guest's `document.hasFocus()` stays false and the in-page `focus()` fires no `focus` event. On logged-out chatgpt.com it filled the composer and enabled its send button.
- **`guest.webContents.insertText(text)`**: lands in every fixture with trusted `beforeinput` and `input` events, React state included, at the caret an earlier CDP click left after host focus was handed back; the text is in place when the promise resolves. With nothing focused in the page nothing lands anywhere, and it crashes the renderer in the two cases above.
- **`guest.webContents.sendInputEvent`** (keyDown, char, keyUp): lands in every fixture with fully trusted `keydown`, `keypress`, `beforeinput` and `input`; Unicode and emoji through `char`, Backspace and Tab work. Meta+A did nothing in a textarea, so macOS editing chords still need the `commands` field and the focus reclaim. It cannot reach an element inside an OOPIF: nothing landed anywhere.
- **A chord's key through `sendInputEvent`, then `document.execCommand` in the typing world** (Electron 45.4.1, 2026-12-01, a never-shown window and one shown inactive): the page gets a trusted keydown with `metaKey`, and `selectAll`, `undo` and `redo` run on the field focus is in, after which `insertText` replaces the selection; the host keeps its caret, and the unhandled chord reaches no menu. This is how select all, undo and redo go without focus, with the command skipped when the page prevents the keydown, as CodeMirror does for its own Mod-a. Electron's `webContents.selectAll()`, `undo()` and `redo()` on the guest act on the window's focus instead: `selectAll()` selected the host's input and nothing in the guest.

- **Every chord through `sendInputEvent`** (Electron 45.4.1, 2026-12-04, a never-shown window whose host input held focus, an application menu binding Command+W, Option+Left, Command+Left and Command+Enter): the guest's renderer moved and deleted by word for Option+Left, Option+Right, Shift+Option+Left, Option+Backspace and Option+Delete in an input, a textarea and a contenteditable, and the page got a trusted keydown for every other chord (Command+Enter, Command+B, Command+W, Control+K). Command+Left, Right, Up, Down and Backspace did nothing, so those run in the page as `Selection.modify` (a delete extends to the line's start, then `execCommand('delete')`). No menu item fired and the host kept its focus and value. In the running app, a stand-in agent pressed each of these chords and Command+W and Command+T into a textarea in a tab without focus: every one landed where a keyboard would put it, all 46 keys went without focus, no command took focus, and no tab chord ran.

One refused chord does not stop what an agent chains after it: `press Meta+a; keyboard inserttext "…"` in a tab whose group was not shown had the select-all refused and the text delivered, so an automation's YAML went in ahead of the old one instead of replacing it. That is why select all has a focus-free route rather than a better refusal.
- **CDP `Input.*` on an OOPIF's own session** lands in the frame without focus, key events included, while the same command on the guest's main frame leaked to the host.
- **A `WebContentsView` in the same window** never leaked to the host (CDP keyboard input to an outermost WebContents does not follow the window's focus tree), but in the never-shown window its key events, from CDP or `sendInputEvent`, were dropped; only `Input.insertText` landed. A shown, focused window was not tried.

Translating input into in-page JavaScript, which a comparable Electron product with the same `<webview>` architecture does for every input command, was the other way out. It was not taken: synthetic events carry `isTrusted: false`, which matters most on the sign-in pages we support, and a translator reimplements text editing while still failing on cross-origin frames. `execCommand('paste')` returns false inside a guest and a bare synthetic `ClipboardEvent` carries a null `clipboardData`; constructing it with a `DataTransfer` does deliver the payload. Paste and IME composition were not tried on any focus-free route.

## A click that leaves the person's caret alone, measured

What the rest of this finding cannot avoid on a `<webview>` is the press itself: whatever carries it, a mouse-down routed to the guest focuses the guest's WebContents in the browser process, and the window's keyboard goes with it until the renderer moves DOM focus back. Measured on 2026-11-15 with Electron 45.2.3.

How the press is sent, on a `<webview>` guest, with the host's input holding the caret and the guest under focus emulation (a never-shown window; the host's focus tree read through a key on the host's own debugger):

| Route | Host keeps the caret | The page gets |
| --- | --- | --- |
| CDP `Input.dispatchMouseEvent` | no | `mousedown`, `click` |
| `webContents.sendInputEvent` mouse events | no | `mousedown`, `click` |
| CDP `Input.dispatchMouseEvent`, right button | no | `mousedown` |
| CDP `Input.dispatchTouchEvent` under touch emulation | no | `mousedown`, `click` |
| CDP `Input.synthesizeTapGesture` | no (the host's focus goes to its body) | nothing |
| `sendInputEvent` `gestureTapDown`, `gestureTap` | yes | nothing |
| In-page `el.focus()`, then `sendInputEvent` Enter | yes | a trusted `click`, no `mousedown` |

Keyboard activation is the only route that keeps the caret and clicks, and only for what Enter activates (buttons, links, form controls). A menu that opens on `mousedown`, most custom widgets and anything clicked by coordinates would stop working, so it is no general route.

Where the guest lives, in a shown window holding OS focus on the MacBook, with a CDP press into the agent's page and the window's host input holding the caret (read through `BrowserWindow.isFocused`, `webContents.isFocused` and the host's focus tree, since nothing on that machine could send a real key):

| Host of the agent's page | Host keeps the caret | Plain CDP typing lands in the page |
| --- | --- | --- |
| `<webview>` in the window | no | yes, having taken focus |
| `WebContentsView` in the window | yes | yes |
| `<webview>` in a hidden second window | yes | yes |
| `WebContentsView` in a hidden window | yes | yes |
| Offscreen-rendered window | yes | yes |

In every case the click fired, a menu it opened stayed open and the window stayed key. Only the `<webview>` takes the caret, because only it shares the window's focus tree. The other hosts are ruled out by what they cost rather than by focus: a `WebContentsView` paints above everything the renderer draws, which is what the guest left the main process to avoid ([browser-guest-stacks-under-the-renderer](browser-guest-stacks-under-the-renderer.md), [the separate-renderers decision](../decisions/2026-11-03-windows-are-separate-renderers.md)), and a `<webview>` cannot move into a hidden window without reloading its page ([in-app-browser](../architecture/in-app-browser.md#a-page-is-in-one-window-at-a-time)).

What ships is the bounce at the press's acknowledgement under focus emulation (`focus-guard.ts`). In the running app on the MacBook, with the window in front and an agent clicking a parked tab about every 280 ms while the chat box was typed into at about 12 keys a second, 0 to 2 of 132 characters went astray, against 126 and 127 before it. The same agent-browser run in that tab (a menu opened on `mousedown` and an item picked, an autocomplete list that closes on blur, `fill`, `type`, `press Meta+a`, a contenteditable, `select`, `check`, `press Enter` to submit, `press Tab`) left the page in the same state with and without it, in a window in front and one off screen.

Tried and dropped:

- **Refusing focus on a parked guest in the window's renderer**, as its `focus` event arrives, without the round trip through the main process. A person cannot click a parked guest (it takes no pointer events), so the refusal needs no guess at who pressed; a reclaim for typing has to be let through. It measured 0 of 132 dropped, the same as the bounce alone, so it is not worth another place that decides where an agent's tab's focus goes.
- **Replaying a person's keys** that reached a guest during an agent's press into the host afterwards (`before-input-event`). Not built: whether a guest's native key events reach the main process is unconfirmed, keys have to be rebuilt from Electron's names with modifiers, dead keys and repeat, held keys reorder against later ones unless every key waits, and dictated text arrives as inserted text rather than key events, so it would miss dictation altogether.

## Related

- [in-app-browser.md](../architecture/in-app-browser.md) covers the guest's ownership and the focus model.
