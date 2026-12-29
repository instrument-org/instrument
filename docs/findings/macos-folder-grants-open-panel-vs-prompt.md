# A folder opened from the panel is not a Files & Folders grant

**Status:** open, working as macOS designs it. Checked 2026-10-22 on macOS 27.0.1 (the macOS test VM, signed preview build, no Apple Account). The iCloud Desktop & Documents case is not verified.

macOS has two separate ways to let Instrument read Desktop, Documents, Downloads or a folder inside them, and System Settings shows only one of them. That is why a person can see Desktop switched off in Privacy & Security › Files & Folders while Instrument reads it, and why access granted through Instrument's own folder panel ("Choose Desktop…" on a chat's card, "Choose the folder…" in Files, the setup page's Change) never appears in that list.

## How it was probed

Everything below was run against the installed, signed app, either through its own window (the folder panel) or as its binary in Node mode from a launchd job (`launchctl submit -l <label> -- /usr/bin/env ELECTRON_RUN_AS_NODE=1 <app binary> <probe.cjs>`, which makes the signed binary its own responsible process), so its own privacy answers applied and a shell's Full Disk Access did not. Each probe is a fresh process, so "readable" means readable by any later process of the app, not just the one that picked. System Settings was read and toggled through its accessibility tree.

## A. The system prompt and the open panel record different things

| | System prompt (Allow / Don't Allow) | Folder panel pick |
| --- | --- | --- |
| Raised by | the app's first listing or read inside the folder | the person choosing a folder in the app's `NSOpenPanel` (`dialog.showOpenDialog`, `showFolderPicker` in `electron-main/rpc/routes/utils.ts`) |
| Where it is kept | a TCC record per app and service (`kTCCServiceSystemPolicyDesktopFolder` and its siblings) | a `com.apple.macl` extended attribute on the picked folder itself, holding an opaque identifier for the app |
| Covers | the whole of Desktop, Documents or Downloads | the picked folder and everything under it, nothing above it: a pick of `Documents/Picked` left `Documents` refused |
| Shows in Files & Folders | yes, as a switch under the app (on for Allow, off for Don't Allow) | no. A pick of a folder never asked about adds no row; a pick of Desktop while its switch was off left the switch off |
| Survives relaunch and reboot | yes | yes, both (reboot checked on the VM; relaunch also seen on a production build earlier) |
| Switch turned off | reads fail at once with `EPERM`, no prompt | no effect: Desktop stayed readable with its switch off, whether it was turned off before the pick or after |
| Removing the app's row with "−" | clears the answers, so unpicked folders ask again | no effect: every picked folder stayed readable |
| `tccutil reset All <bundle id>` | clears every answer; the Documents prompt came back | no effect |
| `xattr -d com.apple.macl` | n/a | exits 0 and changes nothing (the attribute is protected) |

The panel is drawn by macOS out of the app's process, so it lists a refused folder's contents and choosing it is taken as the person's intent. Nothing the person can reach in System Settings undoes a pick. The attribute goes with the folder: on 27.3 a Messages folder moved aside and made again from its files, without the attribute, was refused until it was chosen again. It stays through a change of signing certificate, so a build with the same bundle id signed by another identity read the folder the first one had been given.

A folder the app creates gets the same attribute. With Documents refused, the app made `Documents/AppMade` (creating inside a refused folder succeeds, see [the folder ask finding](macos-folder-ask-holds-listings-not-writes.md)); the new folder carried a `com.apple.macl` and a later process of the app could list it while `Documents` itself still failed with `EPERM`. So an Instrument folder the app made inside Documents stays readable to it whatever the Documents switch says.

The per-user TCC database (`~/Library/Application Support/com.apple.TCC/TCC.db`) is not visible at all on macOS 27: the folder is missing from a listing of Application Support even for a shell holding Full Disk Access. The system database under `/Library` is readable with Full Disk Access. Neither is readable by Instrument, which never holds Full Disk Access.

## B. iCloud Desktop & Documents (not verified)

The test VM has no Apple Account, and signing one in needs a real account with two-factor approval, so this was not run. What follows is inference, to be checked on a Mac with the setting on.

- With Desktop & Documents in iCloud, those two folders are part of iCloud Drive, which macOS serves through its File Provider. An earlier probe found the "iCloud Drive" switch in Files & Folders (`kTCCServiceFileProviderDomain`, prompt "files managed by iCloud Drive") opens all of `~/Library/Mobile Documents`. If that grant also covers a synced Desktop, it would make Desktop readable with the Desktop switch off, the same symptom a panel pick gives through a different route.
- A pick still sets `com.apple.macl` on the folder; whether File Provider keeps or strips that attribute on a synced folder is unknown.
- To check on such a Mac: expand Instrument's row in Files & Folders and note whether an "iCloud Drive" row is there; read `xattr -l ~/Desktop` for `com.apple.macl`; then, as the signed app, list Desktop with the Desktop switch off and the iCloud Drive switch off, then each on alone.

Downloads behaving as expected fits either explanation: it is not part of Desktop & Documents sync, and nobody had picked it.

## C. The greyed "Full Disk Access" row

Under an app in Files & Folders, a greyed "Full Disk Access" row with no switch means that app holds Full Disk Access, which overrides every folder switch, so the switches no longer matter for it. On the VM it appeared under `sshd-keygen-wrapper` (Full Disk Access on) and not under `siriactionsd`, which is listed in the Full Disk Access pane with its switch off. An app that is in the Full Disk Access list but switched off gets no such row.

Not checked: whether the row can lag behind the Full Disk Access pane. If it shows under an app whose Full Disk Access switch is off, look for a second copy of that app (an older beta or a preview has its own bundle id and its own entries in both lists, under nearly the same name).

## D. What Instrument can tell the person

What the app can know about a folder macOS guards:

- **Whether it can read it, now.** A listing (`listFolder` in `lib/chat/folder-look.ts`) is authoritative whatever granted or refused it: open, or `EPERM` from macOS. This is what Settings › Permissions' "Your Mac is blocking this." and the chat's refused card already rest on (`macosRefusedFolders`, `lib/permissions/macos.ts`), so a folder the person allowed in Instrument that macOS refuses is reported truthfully once the app has looked.
- **Not why.** The switch state lives in a database the app cannot read, and a readable folder looks the same whether a switch or a pick opened it. The `com.apple.macl` value is readable by the app on a folder it can already read (and refused with `EPERM` on one it cannot), but its identifiers are opaque.
- **Not without asking.** Looking inside a folder nobody has answered for raises the prompt, so the app cannot quietly check Desktop, Documents or Downloads it has never touched.

So the app can always say truthfully that a folder is blocked, but it cannot explain a Files & Folders list that disagrees with what it reads, unless it keeps its own record. It is the only party that sees every pick: each one comes back through `showFolderPicker`.

A minimal "let the person fix it", as a recommendation:

1. **Lead with the panel on a refused folder.** It works with the switch off, takes one choice, and lasts across relaunches and reboots. System Settings is the second way in, and only works where a row exists: a folder macOS never asked about (Downloads above) has no switch to turn on.
2. **Record each pick of a guarded folder** (path and when) where Settings › Permissions can read it, and show it there: "You opened this folder to Instrument from its folder panel. System Settings doesn't list it." That is the one fact that explains the mismatch, and the app is the only one holding it.
3. **Never offer System Settings as the way to close a folder.** Turning a switch off, removing the app's row and `tccutil reset` all leave a picked folder readable. Instrument's own per-folder rules are the gate a person can actually close.
4. **Decide whether a card's panel should open at the whole guarded folder.** "Choose Desktop…" hands over all of Desktop for good, with no way back in System Settings. Opening at the folder the agent actually needs grants less. This is a product call, not a bug.

## E. Another app's folder on macOS 27

Checked 2026-12-24 on macOS 27.3 (the macOS test VM), with a sandboxed app from another developer, against its `~/Library/Containers/<id>` and its `~/Library/Group Containers/<id>`. The service is `kTCCServiceSystemPolicyAppDataDetailed`, one answer per app whose data it is. macOS never prompts for it.

| | What happens |
| --- | --- |
| `access(2)` on the folder | silent. Answers yes while nothing has been decided, `EPERM` after a refusal, yes after a pick or a grant |
| First listing or read | `EPERM`, a "Data Access Blocked" notice, and a switch for that app under Instrument's row in Files & Folders |
| Later listings | `EPERM`, no further notice |
| Folder panel pick | opens the folder, and it stays open after a relaunch |
| The switch in Files & Folders | opens the folder. From 27.3 it is behind the ⓘ beside Instrument (`folderLine` in `electron-main/windows/privacy-pane-steps.ts`), and it takes a confirmation and the account password |
| Mail, Safari, Trash | `EPERM` from `access(2)` too, no notice, no switch. A panel pick opens Mail's and Safari's folders and can't choose the Trash ([F](#f-what-a-pick-opens-of-apples-other-data)) |

- **A container is two folders.** `Containers/<id>` lists freely; `Containers/<id>/Data` is the guarded one and carries its own `com.apple.macl`. Picking the container leaves `Data` refused, so a look has to be at `Data` (`containerData` in `lib/permissions/macos.ts`) and the panel has to start there (`folderToChoose` in `shared/macos-guarded-folders.ts`). A group container has no such split.
- **Not every container is guarded.** An app extension's container, whose `Data` had no `com.apple.macl`, read freely with no grant.
- **So the notice can wait for the person's Allow.** `ask_permission` checks with `access(2)` alone, the chat's card comes first, and the look that raises macOS's notice happens after Allow. Either way of opening the folder closes the card when the person comes back, and the chat goes on.

Not checked: macOS 26, where the same look raises a system prompt.

### Apple's own apps: Messages and Voice Memos

Checked 2026-12-29 on clean VMs with synthetic data, reading `~/Library/Messages` and `~/Library/Group Containers/group.com.apple.VoiceMemos.shared`: as the released app, and Messages again from its card in a build signed with a test identity. The first read of either is `EPERM` with no prompt, no notice and no row in Files & Folders.

| | Messages (27.3) | Messages (15.8) | Voice Memos (27.3) | Voice Memos (15.8) |
| --- | --- | --- | --- | --- |
| Added by hand under Files & Folders › Instrument (+, the folder, the password) | opens | not tried | stays `EPERM`, with its switch on | not tried |
| Chosen in Instrument's folder panel, nothing added in System Settings | opens, all but `Attachments` | opens, `Attachments` with it | opens | opens |
| After a pick, once the app quits | stays open | stays open | stays open | stays open |
| After a pick, once the Mac restarts | stays open | stays open | stays open | not tried |

- **Messages' database is three files.** `chat.db`, `chat.db-wal` and `chat.db-shm` open together with the one pick, and a message only in the write-ahead log is read.
- **On 27.3 `Messages/Attachments` is a folder of its own to macOS**, which checks `kTCCServiceSystemPolicyPrivateFolders` for that path and refuses it after Messages has been picked. A second pick, of `Attachments`, opens it. Connect doesn't ask for it: the first `export_attachments` macOS refuses raises the chat's folder card for `Attachments` alone. After Allow there the copy went through, and again after a relaunch with no card. On 15.8 the pick of Messages was enough and no second card came. Node's copy leaves `com.apple.quarantine` behind, so the tool puts it on the copy itself.
- **A group container takes two answers**: `kTCCServiceSystemPolicyPrivateFolders`, which adding it by hand gives, and `kTCCServiceSystemPolicyAppDataDetailed`, which macOS logs as "would require prompt" and refuses. Nothing in System Settings offers the second for an Apple app. The panel pick writes `com.apple.macl` on the folder, which passes both.
- **macOS 26.6.2 opens both the same way**, checked in a development build started with its own privacy (`boot --own-privacy`): a chat's read was refused, its card went up, and choosing the folder there opened it. The chat then read a transcript Voice Memos had written itself, from an `.m4a`, and `search_messages` answered. The build's Info.plist needed the Apple Events reason first, without which macOS refuses control of Messages and never asks.

**Connect asks for the folder.** Connecting Messages or Voice Memos looks inside its folder and opens the panel there while macOS refuses it (`folderToChooseFor` in `packages/workspace/src/lib/apps/mac-app.ts`, `allowApp` in `packages/workspace/src/rpc/routes/apps.ts`). The workspace's own process looks, main shows the panel (`services.files.chooseFolder`), and the workspace's process looks again. What follows was checked on 27.3 with a signed build of before that process, when main did all three; that macOS answers a look from the workspace's process the same way once main's panel closes has not been checked.

- A second look, once the panel closes, tells whether it worked. After Cancel, and after Allow on Documents, the folder was still refused and the app stayed not connected.
- Since a pick can't be undone, **disconnecting closes nothing at macOS's level**. What keeps chats out is Instrument's own rule for the two folders ([Apple apps' folders](../architecture/agent-sandbox.md)): with the app disconnected and the folder still open to the process, the shell, native `sqlite3`, `cat`, Node, Python, `read_file` and `ask_permission` were all refused, with other apps' files set to Allowed and a folder rule allowing `~/Library/Messages`.
- Connecting again finishes with no panel, and an app whose folder has closed since reads as not connected the next time it is looked at. A chat that reads it first gets the folder card.

Not checked: a transcript Voice Memos wrote into a `.qta`.

## F. What a pick opens of Apple's other data

Checked 2026-12-29 on clean VMs running 27.3 and 15.8.4, with invented data and no Apple Account, reading as a signed preview build in a process of its own. Instrument reads two of these: the call list (its Phone app) and Safari's bookmarks and history (an app, and the start page's Import). The rest is the list to choose from.

On 27.3 every folder below but Wallet's answered `EPERM` before a pick, without a prompt, though a “Data Access Blocked” notice went up during the checks. One pick in Instrument's folder panel opened each, rows still in the write-ahead log included, and each was still open after Instrument quit and after the Mac restarted. The table is in order of what a chat would gain. Paths are under `~/Library`.

| Data | Folder to pick | What is in it | What a chat gains |
| --- | --- | --- | --- |
| Safari history, bookmarks, Reading List | `Safari` | `History.db` (SQLite): address, title, time of each visit. `Bookmarks.plist`, which has the Reading List in it | All of it |
| Safari open tabs | `Containers/com.apple.Safari/Data`, a second pick | `SafariTabs.db`: windows, tab groups and open tabs. `CloudTabs.db`: tabs open on the person's other devices | All of it |
| Calls | `Application Support/CallHistoryDB` | `CallHistory.storedata` (SQLite): number, name, time, length, answered or missed, in or out | All of it, the iPhone's calls too where the Mac gets them |
| Mail | `Mail` | `V10/MailData/Envelope Index` (SQLite): subjects, senders, recipients, attachment names. Each message is an `.emlx`: a byte count, the raw message, a property list | Attachments saved to a file, which the Mail app can't do. Search in one query, where the app has Mail read a whole mailbox each time and matches only subject and sender |
| Notes | `Group Containers/group.com.apple.notes` | `NoteStore.sqlite`: the text is gzipped protobuf, and a note typed in Notes was read from it. A locked note is encrypted | Speed, and a note's attachments. The Notes app already searches and reads the text |
| Books | `Containers/com.apple.iBooksX/Data` | Two SQLite files: highlighted text, notes on it, books, progress, dates finished | All of it |
| Podcasts | `Group Containers/243LU875E5.groups.com.apple.podcasts` | `MTLibrary.sqlite`: shows, episodes, how far each was played and when | All of it |
| App and site use | `Application Support/Knowledge` | `knowledgeC.db` (SQLite): time in each app, on each site and with media, and notifications | How the person's time went, roughly what Screen Time shows |
| The same, more recent and finer | `Biome` | Streams in Apple's undocumented `SEGB` format, with full page addresses in them | Little over the row above, for a format to work out |
| Stickies | `Containers/com.apple.Stickies/Data` | One `.rtfd` a note, plain RTF | All of it |
| Maps places | `Containers/com.apple.Maps/Data/Maps` | `MapsSync_0.0.1` (SQLite): favorites, guides, searches, with coordinates | The person's own places |
| Journal (not on 15.8) | `Group Containers/group.com.apple.moments` | `moments.sqlite`: entries | All of it, and the most private thing here |
| Wallet | none needed: reads with no permission | `Passes/passes23.sqlite` | Passes. The VM had none, so what a real one looks like is unknown |
| Freeform | `Group Containers/group.com.apple.freeform` | `boards.db` (SQLite) whose board contents were not decoded | Unknown |
| FaceTime | `Application Support/FaceTime`, `Group Containers/group.com.apple.FaceTime` | Links made, and a message store that was empty | Little: its calls are in Calls |
| Reminders, Calendar | `Group Containers/group.com.apple.reminders`, `…calendar` | SQLite | Nothing: both have apps |
| Shortcuts, Weather, notifications, recent items, Focus | `Shortcuts`, `Weather`, `Group Containers/group.com.apple.usernoted`, `Application Support/com.apple.sharedfilelist`, `DoNotDisturb` | SQLite, property lists and JSON. Notifications are cleared after a while | Little |

What a pick does not open:

- **Trash.** The panel can't choose it: started there it opens the home folder, and Go to Folder doesn't offer it.
- **Screen Time's own store**, under `/var/folders`. The panel reaches it and Allow does nothing. A shell with Full Disk Access is refused too.
- **Find My.** The folder opens and the file in it is encrypted.
- **Anything guarded below a parent.** On 27.3, picking the home folder, `~/Library`, `Containers`, `Group Containers` or `Application Support` left what is guarded inside them refused (Accounts, HomeKit, Cookies, AddressBook, the Screen Time group container), so there is no one pick for everything. Nor is one app's folder always one pick: `Maps` inside Maps' `Data` needs its own. No other folder in the table had a refused one inside it, three levels down.

**On 15.8** the same picks opened the same files, and they stayed open after a quit and a restart. That Mac had no bookmarks file, Freeform board, recent items list, FaceTime group container or Find My folder to try. Two things differ. Reading another app's group container before a pick can raise macOS's own "would like to access data from other apps" prompt, as FaceTime's did, so a look has to wait until after the pick. And `Group Containers` itself was picked there before Podcasts, Freeform, Reminders, Calendar and notifications, so for those five it isn't settled that their own pick is what opened them. The Trash was refused and not picked.

**Safari's two files**, read on 27.3 after making a favorite, a bookmark in no folder, a folder with one in it and two Reading List items in Safari itself:

- `Bookmarks.plist` is a binary property list, one tree. Its top level has `BookmarksBar` (Favorites), `BookmarksMenu`, `com.apple.ReadingList`, a `History` placeholder that isn't a bookmark, and the person's own folders and loose bookmarks beside them. Every item has a `WebBookmarkUUID`. One made on this version has `dateAdded` and `previewText`; Safari's starting favorites have neither. A Reading List item gets `ReadingList.DateLastViewed` once opened from the list, some seconds later. The file isn't there until the first bookmark is made.
- `History.db` reads while Safari is running, with new visits still in the write-ahead log. An address that only passed the person on has a row of its own, with `redirect_destination` and usually no title.
- **History keeps the codes that signing in puts in an address**: sign-in links, `code=` and `state=` of a sign-in that came back. `search_history` takes them out before a chat sees an address (`withoutSignInCodes` in `safari-library.ts`).

**How far the formats can be trusted.** None is documented. The two macOS versions already differ (Mail's index has 47 tables on 15.8 and 56 on 27.3), and Mail's `V10` and Wallet's `passes23` have a version in the name. A reader would look its columns up and say plainly when they are missing, as the Messages one does. Right after a restart Mail's index once answered `database is locked` while Mail started, and read 20 seconds later.

Not checked: macOS 26; rows Apple's apps wrote themselves for calls, highlights, podcasts, Journal entries, passes and Mail messages, where the rows were put in by hand and only the columns are Apple's; the notification and recent items lists past their first bytes; attachments inside an `.emlx` or a note; tabs from a real second device; voicemail; and a pick of its own for Accounts, HomeKit, Cookies, AddressBook, News or the Screen Time group container.
