# Steps window

Some setup happens outside Instrument: adding it as a browser in 1Password, turning on an app's own server or command line, allowing something in the Mac's privacy settings. The app can open the other program, but it cannot press anything there, so it says what to do on a small card that stands beside the window the person is now looking at. One card serves every such step, through one call, [`openStepsWindow`](../../apps/studio/src/electron-main/windows/steps-window.ts).

## What it is

A frameless, transparent window of the main process, dark in either appearance, with a title, the steps and a close mark, and nothing else while the steps are up. It is a note about the other window and never the thing to press: the steps are not checkboxes, nothing is clicked through, and they are all shown at once. When the app can tell the steps are done the card says so, offers the way back, and closes itself a few seconds later.

| View | Shows | Used for |
| --- | --- | --- |
| `steps` | numbered lines in a box of their own, joined by a line through the numbers, each with its keys and a few quieter words beside it, or a second line of detail, where it has them | several things to do in the other app |
| `line` | one sentence | one thing to do, a switch in a settings pane above all |
| `done` | a check, a sentence and one button | the watch answered that the steps are done |

A card with the other app's icon opens with both apps' icons on top, arrows between them, and its title under them. The icon is the Mac app's own, read by the bundle id the card stands beside, or the one a caller passes (`besideIcon`): an extension's desktop app passes the extension's own. A card with neither, or whose icon takes more than a second to read, opens with this app's icon alone beside its title. Under the two icons the done view moves them apart, joins them with a line and a check, says what is done in place of the title, and keeps only the button below. A done view with more of the setup still to do (`isPartway`: a step taken in the other app, with the next one back in this app) leaves the icons apart and keeps its sentence.

Its page has no script of its own: a `data:` page under `default-src 'none'`, each button a `steps:` link main reads in `will-navigate` and never follows ([`steps-window-page.ts`](../../apps/studio/src/electron-main/windows/steps-window-page.ts)). The page is loaded once, for the card's first view. Main reaches into it for four things: the card's height, which side its tail is on, marking it as it comes up, and turning it into its next view (`turnScript`).

Its words come from the build and the app directory alone, and every one of them is drawn as text. A card that floats over another app saying what to turn on there is not a place for words a page, an extension or a model wrote, so a caller never passes any through.

## Where it stands

On a Mac the card stands beside the front window of the app the steps are for, named by bundle id (`beside`). It looks every 100 ms at where that window is and goes with it ([`steps-window-place.ts`](../../apps/studio/src/electron-main/windows/steps-window-place.ts)):

- To the window's right, its tail pointing left at the window; to the left when the right has no room; inside the window's bottom right corner, with no tail, when neither side has.
- Up only while that app is in front. It hides when another app comes forward and returns with the app, and closes once the app has been away two minutes or has quit.
- An app in front with no window yet is waited on for a moment, then the card stands alone.

The window's frame comes from the window list, which names a window's owner and frame with no permission asked (`appWindows` in the [native bridge](mac-native-bridge.md)). Its title and its contents would need the screen recording permission, and what is inside it the Accessibility permission, so the card never knows which pane or tab the other app shows: it can stand beside the window and no closer.

Where no window can be read (off the Mac, a build without the bridge, no `beside`) the card floats alone over every app, under the menu bar on a Mac and at the screen's bottom right elsewhere, and can be dragged. Once up it stays where it is, moving only as far up as a taller view needs to keep its foot on the screen.

## How it moves

The motion is the page's own CSS, started by main, and all of it is off under the system's reduced motion setting.

- **Coming up.** The page shows nothing until main marks its body with `data-arrive`, two animation frames after it shows the window: marked any sooner, the arrival runs before the window has a frame on screen. The card comes down 12 px into place as it fades in, then its steps come in one after another, each from just above. A card that returns with its app is marked `again` and only settles: the steps are already there.
- **Another window of the app.** When the app's front window is another of its windows than a look ago (`isAnotherWindow`: its Settings opened over its main window), the card glides across to it, its window moved every 16 ms for 340 ms (`glideAt`). A window that is dragged or resized is followed at once, with no glide.
- **A new view.** The card turns into its next view in place, with no page load in between: the view before fades out under the new one while the card takes its new height, and in the done view the check pops, its tick is drawn, and the button comes up last (under the two icons, they ease apart as the line between them grows and its check pops in). The window itself changes height once: before a taller view grows into it, and after a shorter one has shrunk (`TURN_MS`). Where the new height moves the card (inside a window's corner, at the screen's foot) it glides there.

One card is up at a time: opening one closes the one before it. It belongs to the app window it was opened from and closes with it, and it is not put up at all from a window an agent drives off screen.

## Staying behind the other app

The card must never bring Instrument forward over the app the person is setting up. Three things keep it back:

- It is shown inactive, as a panel on the Mac, floating above other apps' windows and on every Space.
- It cannot be focused, so the app in front keeps the keyboard. It still takes clicks.
- On the Mac the bridge's `preventActivation` tells the window server the window takes clicks without activating its app. Electron's panel type does not do this: AppKit reads the non-activating style only as a window is made, and Electron adds it afterward, so a click on a panel brings the whole app forward. The bridge makes the call AppKit's own initializer makes (`_setPreventsActivation:`), which is not public; on a macOS without it a click on the card brings Instrument forward, and nothing else changes.

## Who opens it

| Caller | Beside | Steps from | Done when |
| --- | --- | --- | --- |
| Connecting a browser extension's desktop app ([`extensions.ts`](../../apps/studio/src/electron-main/browser-view/extensions.ts)) | the desktop app (`DESKTOP_APPS` in `extension-connection.ts`) | `desktopAppSteps` in `shared/browser-extensions.ts` | the app takes this browser, read by sending the extension's own first message again |
| An app directory step that opens an app (`takeStep` in [`apps.ts`](../../apps/studio/src/electron-main/rpc/routes/apps.ts)) | the app the step's `openApp` names | the step's `inApp` lines, or its `text` as one line | the step's own `check` passes, or, for a step with none, the app connects: each look starts its server once the person has let it run |
| Opening a privacy pane ([`privacy-pane-steps.ts`](../../apps/studio/src/electron-main/windows/privacy-pane-steps.ts)) | System Settings | a line per pane, in that file | the permission reads as allowed, for the panes whose answer can be read |

A caller passes `watch`, a function asked every two seconds for up to ten minutes that answers with the done view once the steps are done. A card with no `watch` stays until it is closed or the app goes away.

A caller whose own screen says it is waiting on the card hears the card go through `onClosed`, however it went, and tells its window. The extension caller keeps which extension's card is up and lists it as `stepsCardUp`, so the popover, the Extensions page and the app's page show Connect again once the card is closed, and their Cancel closes the card (`browserExtensions.closeDesktopAppSteps`). The app step caller does the same for the card in the window that waits on a step: `apps.live.stepsCard` gives the app and the step whose card is up, or null, and `apps.closeStepsCard` closes it.

## Adding a step

A new place that sends the person into another app calls `openStepsWindow` with the app's bundle id and a view. Write each step as what the person does, in the other app's own words for its controls, and add a shortcut only when it has been pressed in that app: a wrong key in a card that cannot see the app is worse than none.

For an app in the directory, the lines go on the step that opens the app, as `inApp` in the app's `service.json` ([the steps plan](../plans/app-ways-and-steps.md)). A step without them shows its `text`.

## Testing

Where the card stands and when it is up are pure functions with their own tests (`steps-window-place.test.ts`), and so is the page (`steps-window-page.test.ts`). What only a screen shows (the tail, the card following a window and gliding to another, how it comes up and turns, which app is in front after a click) is checked on a Mac test host: put the card up beside any app, click its body, its button and its close mark, and read the app in front after each with `lsappinfo front`.
