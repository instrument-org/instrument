# Dialogs answer to keys, and show them

A dialog behaves like a desktop app's, not a web page's: Return presses its default answer and Esc cancels, wherever the keyboard is in it, and each of those buttons shows its key. A web page's dialog leaves the keyboard on whichever button it focused first, so Return can mean Cancel one time and Delete the next, and nothing on screen says which; that is what makes an app built on web views feel like a web page.

What that comes to:

- **The default answer** is the dialog's filled button. It shows ↩, and Return presses it from anywhere in the dialog except a text field. An outline answer is never the default.
- **Cancel** shows Esc.
- **The dialog opens with the keyboard on itself**, no button ringed. Tab reaches the buttons and Space presses the one focused, for whoever wants them.
- **A dialog opened by a shortcut answers to that shortcut again** where pressing it twice means "yes, do it": ⌘W in the dialog asking before a close stops the chat and closes, as a second ⌘W closes a pinned tab group. That key is what its button shows.

`AlertDialogAction`, `AlertDialogCancel` and `AlertDialogContent` (`apps/studio/src/client/components/ui/alert-dialog.tsx`) do all of this, so a confirmation gets it by using them; `keys` on an action and `onCloseTab` on the content are for the shortcut case.

A `DialogContent` does the same once its filled button is a `DefaultButton` (`apps/studio/src/client/components/ui/answer-buttons.tsx`), with `CancelButton` beside it. A form over a web page passes `pressDefaultOnReturn` as its `onKeyDown`. A button in a card that a key presses only from one of its fields shows the key only while that field has the caret, as a question card's Send does.

**Applies when:** a dialog asks the person to confirm or choose: removing, discarding, stopping, picking between two ways on.

**Not:**

- A reason for Return to submit a form whose fields still need typing: in a text field Return stays the field's.
- A license for a single-key shortcut anywhere else in the app.
- A prompt a site or an extension brings up to get something of the person's: more access, a certificate, their screen. It can appear while they are typing, so a stray Return would say yes. Its filled button is a plain `Button`, which Return presses only with the keyboard on it, and Esc still cancels.
- A key for its own sake: a button gets one where someone would want the keyboard for it.

**Sources:**

- Ruled 2026-11-30 after a second ⌘W canceled the stop-before-closing dialog while it closed a pinned tab group: shortcuts shown, not browser focus, is what makes the app feel native.
- Ruled 2026-12-28: a key belongs where a person is likely to benefit from it, and Return does not grant an extension access.
