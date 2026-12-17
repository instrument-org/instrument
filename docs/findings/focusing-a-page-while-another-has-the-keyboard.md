# Focusing a page while another page has the keyboard leaves the keyboard where it was

**Status:** fixed: the window takes the keyboard from one page before giving it to another (`focusPage`), and main checks where a key lands before it sends an agent's keys by the window's focus (`keysReachGuest`). Measured 2026-12-17 on Electron 45.7.0, macOS.

## Symptom

A person was writing in Slack in one tab group while an agent searched a library site in a tab of another. Each search (`click`, `press Meta+a`, `keyboard type`, `press Enter`) reported success, left the search box as it was, and typed its words into the person's Slack message and sent it: five searches, five messages.

## Cause

Two things had to meet.

**The window's focused element is not where the keyboard is.** `webview.focus()` moves the keyboard when the window itself has it. When another page has it, `document.activeElement` becomes the page just focused and the keyboard stays where it was. Measured with two pages and an input in the window, the landing place read from which web contents raised `input-event` and from which field the text arrived in:

| From | Done in the window | `activeElement` | Keys land in |
| --- | --- | --- | --- |
| the window's input | `b.focus()` | b | b |
| page a | `b.focus()` | b | **a** |
| page a | `a.blur()`, then `b.focus()` | b | b |
| page a | the window's input focused, then `b.focus()` | b | b |
| page a, then an agent's click in b | `a.focus()` | a | **b** |
| page a, then an agent's click in b | `b.blur()`, then `a.focus()` | a | a |

Nothing the app can read tells the rows apart: `document.activeElement` is the page focused last, the window's `document.hasFocus()` is false in all of the page rows, and `webContents.isFocused()` and the `focus` and `blur` events say nothing in a window that is not in front. The last pair is the same fault the other way: an agent's click takes the keyboard, and handing it back to the page the person was in left it in the agent's page, with the person's typing.

**A key took the window's focus that did not need to.** An agent's typing goes to the guest itself and never by the window's focus, apart from a few keys ([CDP keyboard input goes to the focused widget](cdp-keyboard-input-follows-window-focus.md)). agent-browser 0.45.1 began naming the editing command of a select-all (`commands: ["selectAll"]`) where 0.45.0 sent the bare chord, and a key naming commands was one of those few. So each `press Meta+a` on a Mac asked for the window's focus, main was told the agent's page had it, and that chord and the text and Enter after it went by the window's focus to the person's page.

## What holds it

- A chord naming the command it already stands for goes to the guest without focus, as the bare chord does (`inPageEditingCommand`).
- Every place the window focuses a page goes through `focusPage` (`keyboard-home.ts`), which blurs the page that has the keyboard first.
- Before a key or text goes by the window's focus, main sends the release of a key no keyboard has (F24) the same way and sends the command only if the agent's guest raised `input-event` for it. Otherwise the command goes without focus or is refused. With the blur taken out, so that the window names the wrong page again, a key that needs focus is refused and the person's page gets nothing.

A press of the person's in another page between that check and the command, a millisecond or so apart, could still move the keyboard under it.
