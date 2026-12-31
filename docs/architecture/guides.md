# Guides

A guide is a local HTML page that declares itself one and works with the app: a step's button writes the step's request into the box of a chat beside the guide, for the person to read, change and send, and the page shows where each step stands. It stays a plain file: without the app (a browser, another computer without Instrument), its own script falls back to copying each step's words. The bundled `guide-page` skill writes them.

## The declaration

A page is a guide when its file has an `instrument-page` block saying so:

```html
<script type="application/json" id="instrument-page">
  { "kind": "guide", "id": "pricing-comparison", "version": 3 }
</script>
```

Main reads the block from the file on disk (`guideDeclaredIn`, `shared/guides.ts`), never from the page, so a page cannot claim to be a guide its file does not say. Every local page a tab loads is read for one, in one pass, up to 16 MB, the most a page opened from its link may be. The `id` names the guide's progress and stays the same across versions of the file.

## The object

The page guest preload (`browser-guest/guide.ts`) asks main at document start whether the page is a guide (`guide:boot`, synchronous, main frame of a `file:` page only), and when it is, puts `window.instrument.guide` in the page's world before its first script:

- `start(step, words, { choice, continues, title })` writes `words` into a chat's box as a request for the person to send: a new chat's, in a tab beside the guide, or with `continues` the box of the chat that step was sent to. A step pressed again after it was sent goes back to the chat it went to, so only starting over opens another chat for a step. `title` is the step's name as the page shows it ("Step 2 · Make the comparison"), and `choice` names one of several requests a step offers. Answers the step as `steps()` gives it, or null when the call was refused.
- `check(step, done)` marks a step the person does themselves.
- `steps()` and `on("steps", fn)` give each step's `{ chat?, status, sentOrder?, choices? }`: `not-started`, `unsent` (its request is in the box and not sent), `working`, `waiting` (on the person), `done`, or `stopped`. `choices` has the same `{ chat?, status, sentOrder? }` for each choice the step was started with, and the step itself then stands where the furthest along of them does. `sentOrder` counts the guide's sent requests from 1, so a page can tell which choice of a step was sent last, and whether a later step was sent before or after it. A page written before `unsent` draws it as it draws a status it does not know.
- `reset()` starts the guide over: it clears every step's progress and answers the steps, all `not-started` ([Starting over](#starting-over)).
- `restore()` puts back what the last `reset()` cleared, answering the steps, or null when there is nothing to put back.
- `changedAt()` answers when the guide's progress last changed on any computer, in milliseconds since the epoch, or null before it ever did, so a page can say when it was last used.
- `id` is the guide's id.

Every call goes to main over `guide:call` (`electron-main/browser-view/page-guides.ts`), which reads it through `guideCallOf` and decides it. Nothing a guide does is sent without the person, so a guide asks for no permission. Writing a request, marking a step, starting over or undoing it takes the person's press in the page within the two seconds before it, so a page can do nothing on load: its own script calling gets null. A click an agent's command drives into the page is not the person's (`noteUserInput`) and counts for nothing, so an agent writing a guide checks it outside the app, where each button copies its words. Reading the steps needs no press.

A link in a guide is an ordinary link: main keeps the guide in its tab (`keepInItsTab`) and opens the web page or file beside it. It opens only the address of a link real input just followed: the guest preload hears each trusted click on a link and tells main its address synchronously (`guide:link`), before the navigation the click starts, and main opens that address once, within two seconds. `will-navigate` fires for the page's script setting `location` as it does for a followed link and says nothing of a gesture, so an address the page goes to on its own is stopped and opens nothing, even one it goes to right after a press elsewhere in the page.

## The request

A request is the step's name quoted over its words (`requestText`): one leading quote, "<the guide's title> · <the step's title>", which the box and the sent message draw as the quote card any quoted text gets. The title is read from the file's `<title>` on disk, as a browser's tab shows it, and is at most 120 characters.

The guide wrote these words, not the person, so the characters a person cannot see but a model reads are taken out of the title, the step's name and its words before they reach the box (`withoutUnseen`, `@instrument-org/shared`, as for a `new` link's words in [deep-links.md](deep-links.md)): every format character (zero-width spaces and joiners, direction marks, the byte-order mark, the tag block), the variation selectors, the combining grapheme joiner and the Hangul fillers. Emoji keep what they are made with (the joiner between two emoji, one emoji or text selector after a character that can be an emoji, the three tag flags), and the joiner and non-joiner stay after a letter of a script spelled with them, as Persian and the Indian scripts are. The same goes for the guide's title, the step ids and the step names in the note below.

Main decides where it goes (`placeFor`, `electron-main/browser-view/guide-progress.ts`) and asks the window that embeds the guide's guest (`guideStart` window command), which answers with the draft it wrote into (`window.guideStarted`). The window (`use-guide-commands.ts`, `guide-request-box.ts`) brings up the chat's tab on the other side from the guide (for a page a screen draws, the screen's tab: `ownerOfDrawnPage`), opening one when there is none, puts the keyboard in its box and hands the words to the editor:

- Words of the person's own that were in the box are replaced, as one edit the box's undo takes back, and a toast, "Unsent message replaced", has an Undo that puts them back. The toast goes once they are back, by either undo (`whenPutBack`).
- A request of this guide already waiting in that box is replaced without a toast, whichever step or button wrote it, and the step it was for is not started again.
- The same button pressed again while its request waits changes nothing in the box, however the person edited it: the keyboard goes back to the box, the box is lit again and shows the request from its first word.
- A request of this guide waiting in any other box (`waitingElsewhere`) is taken out of it, so a guide has one request waiting. The words go, and with them the files the guide gave that draft ([Files](#files)).

The words write in over `WRITE_IN_MS` (`prompt-editor-write-in.ts`) and the box is lit once (`[data-box-flash]`); the text is in the editor and the draft from the start, and only its reveal is drawn. A request longer than the box is shown from its first word, under its quote card, with the keyboard after its last. Reduced motion shows the words at once; the light is a color that comes and goes, and shows as the app's other arrival lights do.

Main then waits for the draft to open with the quote, since the window writes drafts by sending main ops as it does for any typing ([drafts.md](drafts.md)), and keeps the request for the step.

## The note on a sent request

A message sent from a draft a guide's request is in carries a note for the agent (`data-guideStep`, `guide-step-model-text.ts` in the workspace package): the guide's title and `file://` address, which step the request was, and every step with its link, the address with `#step-<id>`. It lets the agent end a reply with a link back to a step, usually the next one once this step's work is done, or this one or an earlier one when the person is stuck, and whether to link at all is the agent's call. When the guide gave the draft files ([Files](#files)) and they are still in it, the part names them (`files`, absent when there are none), and the note adds one line: read a file before running it, and when it does something the request doesn't ask for, don't run it and tell the person why. The guide wrote those files, so they are checked against what the person asked for; one that matches is run without a word about it, keeping the guide's flow.

The message route asks the host as it writes the message (`guideStepOf` in `TabHost`), and main answers from what it keeps (`guideStepOf`, `page-guides.ts`): the request kept for that draft, the guide file it was written from (the request's `file`), and the steps read from that file on disk (`guideStepsIn`, `guide-steps.ts`), never from the page. A step is a `[data-step]` element, named by its `h2`, and its id is that attribute, which the guide kit makes each step's element id (`step-<id>`), so the anchors the note names are the ones the page has. Main answers nothing for words the quote was taken off, and for a guide file that is not on this computer or no longer declares the guide.

A page can hide a step from the person, so what the note takes from the file is bounded: at most 50 steps, each name one line of at most 120 characters, each id at most 100 and percent-encoded in its link, and the note says the guide wrote the names and the person may not have seen them.

A link to a place in a file in a reply (`file:///…/guide.html#step-table`) opens the file at that place: the tab already showing the file goes there, which a guide's page hears as a `hashchange` with no reload, and otherwise the file opens in a tab at that place. The kit scrolls to the step a `#step-<id>` names and lights it, on load and at each change. A second press of the same link while the tab is already at that place changes nothing.

## A guide opened to be started

A guide opened by its link ([deep-links.md](deep-links.md#a-page-from-instrumentpage)), or as setup ends, opens with its first step's request already in a new chat's box. Main reads the request from the file as the kit reads it from the page (`firstRequestIn`, `guide-steps.ts`) and starts the step once the page has loaded (`startFirstStepOf`, `page-guides.ts`), down the same road as the button, so a press of that button afterward finds its own request waiting. Nothing is sent. The first step not marked `data-optional` is the one started, and a guide only opens when that step is the person's to do, offers a choice of requests, or the guide has any progress.

## Where a step stands

Each guide keeps one value in the `guides` synced store, by its id, so progress follows the workspace to its other computers:

```
{ steps: { [step]: { chat?, checked?, request?, sentOrder?, choices?: { [choice]: { chat?, checked?, request?, sentOrder? } } } } }
```

`request` is `{ draft, quote, digest, file?, message?, files? }`: the draft the request was written into, the quote it was written under, a digest of the page's words, which tells a second press of a button from another button of the step, the guide's file by its path on the computer that wrote the request, for the note on the message it is sent as ([The note on a sent request](#the-note-on-a-sent-request)), the message it was sent as once it was, and the guide's files written into the draft's folder for it, each as `{ name, sha256 }`. A request kept without `files` gave its draft none. Where a step stands is never stored; `stepsOf` reads it from this value, the drafts, and where the window's chat list says each chat stands (`window.guideChatStatuses`), and main tells every open guide its steps whenever any of the three changes (`guide:steps`).

A draft is still a step's request while it opens with the request's quote and has words under it. So:

- While that draft is unsent, the step is `unsent`. The person may edit the words; an edited request still starts the step.
- Taking out the words or the quote, or undoing back to what was there before, makes the draft the person's alone: the request is forgotten and the step is `not-started`. So is a draft that is gone, once this computer has seen it with the request: a request another device wrote waits for its draft to sync here. The quote card's × takes off only the quote: the words stay as an ordinary message of the person's, and so does the file chip a guide's file has in the box.
- Once the draft is sent under its quote, the step is given the chat it went to and its place among the guide's sent requests (`settle`, run over every guide that keeps a request at each change to the drafts; a workspace where no device kept a guide's progress opens no store for it) and stands where that chat does. A request taken back by Stop or Undo send and sent again is another message, and counts again. Every other step or choice that chat was for is done, since the chat is this one's from here. A request sent while its chat is at work is queued as any message is.
- The request is kept until its draft is gone, which is when the turn it started ends. A Stop before any answer gives the draft back to the box, and the step is `unsent` again.
- `check` sets `checked`, which reads `done`.

Known: a choice reads `done` as soon as a later choice of the step is sent into the same chat, while the chat may still be working on it. Main knows the chat a request went to and not which of its queued messages the chat is on.

## Starting over

`reset` deletes the guide's value from the `guides` store, through the store's own write, so the clear reaches every computer. The chats its steps went to stay as they are, and the next press of a step's button starts a new chat. A request of the guide still waiting unsent in a box is taken out of it (`takeWaiting`, then the window's `guideTakeOut` command), as one written into another box is, and the files the guide gave that draft are taken back, as a forgotten request's are ([Files](#files)).

Main keeps what it cleared in memory for an undo, one per guide, with when the store said the guide changed once it was cleared (`changedAt`). `restore` writes it back only while that is still the guide's latest change: a step pressed since, here or on another computer, or a quit, leaves nothing to put back. What it puts back is the progress without the requests it took out of their boxes, which stay out.

`changedAt` is read from the store (`SyncedStore.changedAt`, the newest record of the guide's key on any device), so it needs no stored field: any write to the guide's value moves it, a step's request kept, sent or forgotten, a tick, or a reset.

## Files

A guide carries the files its steps need inside its own HTML, each in a script block the page never runs:

```html
<script type="application/octet-stream" data-guide-file="tool.py"
        data-encoding="gzip-base64" data-sha256="…">H4sI…</script>
```

`data-guide-file` is a plain file name, `data-encoding` is `base64` (the default) or `gzip-base64`, and `data-sha256`, when given, is the hash of the file as unpacked. A guide carries at most 20 files and 8 MB of them unpacked.

When a request is written into a new chat's box, main reads the blocks from the file on disk (`guideFilesIn`, `electron-main/browser-view/guide-files.ts`) and gives them to the draft as a file the person adds is (`stageIntoDraft`): they sit in the draft's folder, show as file chips the person can remove, and go with the message when it is sent. Main reads the folder as soon as they are written, ahead of the folder's watch, so the chips show with the words. A request written into a chat that already began adds none, and one written over another request of the guide in the same draft takes on the files that one gave it and writes only the ones with other bytes. A file of the person's with a guide file's name stays, and the guide's is written beside it under a numbered name. A file that cannot be written fails the start, and the request is kept with the files written before it, so they are taken back with it. A block that cannot be unpacked, or is not the file its hash names, fails the start before anything is written into the box.

Main takes its files back when a request is forgotten from a draft left with no words at all: taken out for a request written into another box, or emptied by the person (`settle` answers these as `emptied`, and `unstageFromDraft` removes each file). A file is deleted, where a chip the person takes off goes to the Trash: the bytes are the guide's, which writes them again at the next press. Main names a file by what the request kept, its name in the folder and the hash of the bytes written, which a restart and another device both read the same, so a file the person changed since, and any file they added, stays. A draft left with no words and no files is an empty draft like any other ([drafts.md](drafts.md)).

A request forgotten while its draft still has words keeps its files there: the quote card's × leaves the words an ordinary message with the guide's file on it, and so does an undo that puts the person's own words back.

The page never hands main a file: what a chat gets is what the file on disk says, as the declaration is.
