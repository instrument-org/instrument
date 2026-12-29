# Extensions can't record a tab or the screen, though Electron can

**Status:** open, checked 2026-12-29 on Electron 46.0.0-beta.7 with a bare probe (below), never in the app.

Neither Electron nor `electron-chrome-extensions` defines `chrome.tabCapture` or `chrome.desktopCapture`, so a recorder installs and fails when it starts ([`extension-support.ts`](../../apps/studio/src/electron-main/browser-view/extension-support.ts) names it on the Extensions page). What both APIs hand an extension is an id it gives to `getUserMedia`, and Electron makes that id for a tab: `webContents.getMediaSourceId(requestWebContents)`, used with `chromeMediaSource: "tab"`.

## What recorders call

Read from the store packages of that day:

| Extension | Asks for | Records in |
| --- | --- | --- |
| Loom | `tabCapture.getMediaStreamId`, `tabCapture.capture`, `desktopCapture.chooseDesktopMedia` | an offscreen document or a pinned tab |
| Screencastify | `tabCapture.getMediaStreamId` with a `consumerTabId`, `desktopCapture.chooseDesktopMedia` | a tab of its own |
| Awesome Screen Recorder | the same, and `tabCapture.capture` | an offscreen document or a page of its own |
| Speechify | `tabCapture.getMediaStreamId`, sound only | an offscreen document |

## The probe

A `session.fromPath` profile, an unpacked MV3 extension and a hidden page that changes color and plays a tone, recorded for four seconds with `MediaRecorder` at up to 1280x720:

| Stream | Recorded in | Result |
| --- | --- | --- |
| Tab | extension page | 82 frames, sound, a 150 KB WebM |
| Tab | offscreen document | 80 frames, sound, a 150 KB WebM |
| Screen | extension page | not learned: `desktopCapturer.getSources` gave no screens |

With no size limit the tab came as 5120x5120 and `MediaRecorder` wrote nothing. Every recorder above sets a limit.

## What building it has to handle

- **The permission request names the wrong page.** A tab stream raises `display-capture` on the session with the *recorded* tab as its `webContents`; only `details.securityOrigin` names the extension. `mayAskToShareScreen` would judge the click in the recorded tab.
- **The offscreen guard refuses every `getUserMedia`** ([`offscreen-guard.ts`](../../packages/electron-chrome-extensions/src/browser/offscreen-guard.ts)). A tab stream is safe to let through; a microphone or camera there ends the app, so a voice-over recorded in an offscreen document needs an Electron fix.
- **The id is for one page and lasts 10 seconds.** A worker calling `getMediaStreamId` without a `consumerTabId` means any page of the extension, so the id has to be made for its offscreen document or found another way.
- **Chrome gives a tab only after the person clicks the extension on it**, and marks a tab being recorded. Both would be ours to do.
- **`chooseDesktopMedia` needs a picker.** The one for pages ([`screen-share.ts`](../../apps/studio/src/electron-main/browser-view/screen-share.ts)) lists screens and windows; on macOS 15 and later the system's own picker answers only `getDisplayMedia`.
