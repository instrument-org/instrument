# Guides

A guide is a local HTML page that declares itself one and, once the person allows it, works with the app: its buttons start chats beside it, open pages beside it, and show where each step stands. It stays a plain file: without the app (a browser, another computer without Instrument), its own script falls back to copying each step's words. Guides are behind the Developer flag Guides (`features.guides`).

## The declaration

A page is a guide when its file has an `instrument-page` block saying so:

```html
<script type="application/json" id="instrument-page">
  { "kind": "guide", "id": "pixquare-variations", "version": 3 }
</script>
```

Main reads the block from the file on disk (`guideDeclaredIn`, `shared/guides.ts`), never from the page, so a page cannot claim to be a guide its file does not say. The `id` names the guide's progress and stays the same across versions of the file.

## The object

The page guest preload (`page-editor-guest/guide.ts`) asks main at document start whether the page is a guide (`guide:boot`, synchronous, main frame of a `file:` page only), and when it is, puts `window.instrument.guide` in the page's world before its first script:

- `start(step, words, { continues })` starts a chat with `words`, and the guide's [files](#files), in a new tab beside the guide, or with `continues` sends the words to the chat that step started and brings it up beside the guide. Answers `{ chat }`.
- `open(url)` opens a web page or a file beside the guide.
- `check(step, done)` marks a step the person does themselves.
- `steps()` and `on("steps", fn)` give each step's `{ chat?, status }`: `not-started`, `working`, `waiting` (on the person), `done`, or `stopped`.
- `id` is the guide's id.

Every call goes to main over `guide:call` (`electron-main/browser-view/page-guides.ts`), which decides it.

## Files

A guide carries the files its steps need inside its own HTML, each in a script block the page never runs:

```html
<script type="application/octet-stream" data-guide-file="tool.py"
        data-encoding="gzip-base64" data-sha256="…">H4sI…</script>
```

`data-guide-file` is a plain file name, `data-encoding` is `base64` (the default) or `gzip-base64`, and `data-sha256`, when given, is the hash of the file as unpacked. A guide carries at most 20 files and 8 MB of them unpacked.

When a step starts a new chat, main reads the blocks from the file on disk (`guideFilesIn`, `electron-main/browser-view/guide-files.ts`) and the window sends them with the chat's first message, as files the person attached: they land in the chat's `attachments/`, show on the message, and the agent is told where they are as it is for any attachment. A step that continues a chat sends none. A block that cannot be unpacked, or is not the file its hash names, fails the start, so a chat never begins with some of its guide's files.

The page never hands main a file: what a chat gets is what the file on disk says, as the declaration is.

## Leave

Each call needs the person's leave, given once per file by its path and kept in this computer's machine folder (`guide-grants.json`), since what names something on this computer stays there. Every call but reading the steps needs a press of the person's in the page within the two seconds before it, so a page can do nothing on load, allowed or not. The first such call asks, as a page dialog of kind `guide` drawn over the page (`browser-page-dialog.tsx`), and calls made while it is up share its answer. Reading the steps never asks. A copy of the same guide at another path (a download, a link's copy) asks again.

A guide in a tab an agent is at work in (`chatWorkingIn`) has leave for as long as its page is open, without asking and without anything kept, so the agent that wrote a guide can try it. Its chats are ordinary chats, started as the person's would be.

## Chats and status

Main asks the window that embeds the guide's guest (`guideStart`, `guideOpen` window commands) and waits for its answer (`window.guideStarted`). The window (`use-guide-commands.ts`) opens a new-chat tab beside the guide's tab (for a page a screen draws, the screen's tab: `ownerOfHostGroup`), and starts the chat there with the default model through `startChat`'s `onChat`.

Each step's chat and the person's ticks are kept in the `guides` synced store, one key per guide id with `{ steps: { [step]: { chat?, checked? } } }`, so progress follows the workspace to its other computers. Where each chat stands comes from the window's chat list (`window.guideChatStatuses`), and main tells every open guide its steps whenever either changes (`guide:steps`).
