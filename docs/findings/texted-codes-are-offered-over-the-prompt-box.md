# A texted code is offered over an empty prompt box on macOS

**Status:** open, left as it is on purpose. Checked 2026-12-28 on macOS 27.0.1 with Electron 46.0.0-beta.7. A workaround covers part of it and is not worth its risk to typing.

When a verification code arrives in Messages, macOS can offer it over the prompt box, where nobody wants one. The same offer over a sign-in page in the in-app browser is wanted, and the two cannot be told apart by any setting.

## What decides the offer

AppKit's `NSAutoFillHeuristicController` has a path for views that are neither `NSTextField` nor `NSTextView`, which is how it sees Chromium's `RenderWidgetHostViewCocoa`. Read from its disassembly and confirmed by running it, it offers a code when all of these hold:

- a code was delivered recently
- the view has an input context, so a text field is focused (Chromium returns none for a password field)
- `selectedRange` is `{0, 0}`, a caret at the very start, which in practice means an empty field
- the caret has a rectangle on screen

It never asks what kind of field it is. `autocomplete="one-time-code"` changes nothing, and Chromium's view has no `contentType` to answer with.

## What does not work

- **`NSAutoFillRequiresTextContentTypeForOneTimeCodeOnMac` in the Info.plist.** It asks for a content type Chromium never gives, so sign-in pages lose their codes too. It shipped in 0e4e92659 and was removed in 525b359b5.
- **Switching `NSAutoFillHeuristicsEnabled` as focus moves.** It is one value for the app, and AppKit's helper for reading such defaults keeps the first answer. Dev builds turn it off at launch (`setup-environment.ts`), so the offer has to be checked in a packaged build.
- **A plain `<input>` or `<textarea>`.** An empty one always reports `{0, 0}`, and nothing can be put ahead of its caret.

## The partial workaround

In a contenteditable editor, a line break laid out ahead of the first line puts the caret at 1, and AppKit stops offering. As a ProseMirror widget at position 0, holding an `aria-hidden`, absolutely positioned `<div><br></div>`, it passed the composer's tests. Three things came out of trying it:

- **It misses focus set by script.** Chromium sends the browser process a new selection only while it handles input (`RenderFrameImpl::DidChangeSelection`), so a box the app focuses, as at launch, keeps the last range sent. When that was `{0, 0}` the code is still offered until the first click or key. `webContents.adjustSelection({ start: 0, end: 0 })` did not refresh it in an empty box.
- **It breaks composition unless removed in time.** With the widget there, composing `に`, `にほ`, then committing `日本` in an empty box gave `に日本` every time. Showing it only in an empty box and removing it on `compositionstart` fixed that in simulated composition. In normal flow with no height, instead of absolutely positioned, it lost the text when the steps came quickly.
- **A zero-width character in place of the line break** works on AppKit the same way but shows up in the box's `textContent`.

VoiceOver, a real input method, a real texted code, and a box typed in and then cleared were not tried.

## What would reopen it

- People reporting the offer after clicking into the box, which the workaround does cover.
- Chromium answering `contentType` from `autocomplete`. The Info.plist key may then do what it was added for: codes only in fields that ask for one.

Replacing AppKit's private methods from inside the app would cover every case, and any macOS update could break it.
