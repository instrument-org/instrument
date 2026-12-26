# Plan: Help in place of the bell

Status: done. Help is a built-in page at `/help` (`HelpPage` in `apps/studio/src/client/components/help/help-page.tsx`), opened by the ? at the sidebar's foot (`HelpButton`), ⌘K and the address field; the bell is gone. Not built: a page of the reports a person sent (the API has no way to list them) and a page about this computer's own state.

The bell put what the app had to say behind a popover nobody opened on purpose, and Help was a three-item menu beside it. Both become one page, a place worth opening on a quiet day too.

## The page

- **A tab group of its own**, like Settings and Files, with an address, so the address field and ⌘K find it. One tab whichever page inside it is up (`tabIdentityOf`), and the ? asks for Help itself over a page inside it (`asksPartOf`), since what its dot points at is there.
- **The title and the version**: the version line opens About, and says where updates stand.
- **A box to ask about Instrument**, the app's own composer with its mic and model. Sending turns Help's tab into the chat (`startChat`) as a step on in its history, so Back and the ? both bring Help back, and the chat's first message says it was asked in Help (the `help` screen), so the agent reads it as a question about Instrument.
- **The ways to reach the team** right under the box, so they never scroll off: Send feedback, Support, Keyboard shortcuts.
- **What needs the person**, as cards on the page's faint gray, laid out as a toast is (a filled icon in the color of how urgent it is or a picture, the title, the chat it is about on a line of its own, the sentence, the buttons under the words) with the card's own button solid, most urgent first: an update ready, critical notices, crashes and hangs to report, then the rest. A card's own button does its job where it already lives (Settings, the report dialog); a link that leaves for the browser reads `Label ›` under the line. A request of the agent's (the disk card's Find what's taking up space) opens a prefilled draft beside Help, as every such request in the app does (`ask`). The × at a card's right dismisses it for good, on every card but an update's.
- **From the Instrument team**: the service's notices that need nothing done (`fromTeam`, `info`).
- **What's new**: the three newest releases, a card each side by side (stacked where Help is narrow) with its opening line cut to three lines, the one running and an update ready marked; a card opens What's new at that version (`?version=`), and See all opens it at the top.

## Pages inside Help

What's new (`/help/whats-new`), Keyboard shortcuts (`/help/shortcuts`) and About (`/help/about`) open in Help's tab, shown as `Help › page` in the address field, and Back returns to Help. `instrument://screen/release-notes`, `screen/shortcuts` and the new `screen/about` and `screen/help` open them; `/release-notes` redirects for tabs and links left at it. ⌘/ still opens the shortcuts over the window, and Settings keeps its About.

## What the bell did, and where it went

- **Notices by severity** are unchanged: `info` is the ?'s dot, `important` one toast, `critical` a toast that stays and a red dot until the cause is gone. The toasts stand at the window's top right with the app's other toasts (`NoticeToasts`).
- **Seen** is Help being the tab up in the window with the keyboard. While it is the tab up, in any group, the toasts go away and none shows.
- **Crashes and hangs** never toast, as before: a card and a red dot.
- **An update ready** where it installs by itself is the ?'s dot and Help's lead card, after the same day's wait the pill had (`showsReady`); the Update pill stays only where it can't (a Linux package), and for Can't update.
- **The sidebar's button**, while the sidebar is hidden, carries the ?'s dot as it carried the bell's (`useSidebarAlert`).
