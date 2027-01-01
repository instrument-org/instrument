# The kit's files and functions

Every file in `kit/` and every function it defines, with what each draws and takes. [`KIT.md`](KIT.md) is how a page is made with these. `node .agents/wireframe-kit/piece.mjs <name or word> …` prints one function's line with its arguments and a call, so there is no need to read this file through.

The shared scenario is the chat "Help desk pricing against competitors" (`PRICING_TITLE`, `pricing(stage)` for its transcript): someone at a help desk company lining up competitors' list prices against their own plans, filed under the Pricing project. The other `ROWS`, the `PROJECTS`, the Instrument folder's `FOLDER_ROWS`, and the competitors' `PAGES` all come from it, prices invented; the `RELEASES` are the app's own release notes. Keep new data to work people do for a business, and add to it rather than renaming what is there. A third party's logo is inlined in `brands.js`, never a runtime URL.

## The files

| File | Draws |
| --- | --- |
| `brands.js` | `BRAND_URI`: brand marks as data URIs (`openai`, `claude`, `anthropic`, `googlegemini`, `grok`, `gmail`, `notion`, `figma`, `instrumentglyph`, the Apps directory's `googledrive`, `slack`, `hubspot`, the browsers `googlechrome`, `microsoftedge`, `brave`, `safari`, …). A service in the app directory has the directory's own icon |
| `marks.js` | The small pieces: `brand` (`brandInk` in the text's color), `lineGlyph` (the Instrument glyph as a line), `letterMark`, `fileMark`, `filePicture` (a picture in small), `openFileMark(kind)` (an open file's mark: the picture itself for a picture), `finderIcon`, `pathSeparator` (the triangle between a path's folders), `strokeIcon(paths)` with the app's own `NEW_TAB_ICON`, `DUPLICATE_ICON` and `TAB_GROUP_ICON`, `tabMark`, `tabTitle`, `pulse`, `bars2`, `kbd(keys, { held })`, `projectTint` |
| `controls.js` | Buttons and form controls as `components/ui` draws them |
| `scenario.js` | The shared, invented data: `SITES`, `FILES`, `ROWS`, `GROUPS`, `PROJECTS`, `FOLDER_ROWS`, `PAGES`, `APP_ROWS`, `RELEASES`, `BAR_BOOKMARKS`, `BOOKMARK_ROWS`, `PRICING_TITLE` and `pricing()` |
| `window.js` | The window: the ground, the sidebar with its Projects row, project wells and tab group rows, a row's picture, each side's card, the side panel (docked or floating) and its drill-ins, `appWindow`, `tooltip` |
| `inbox.js` | A project's mark and words, a tab group's menu (`groupMenu`) and a project's menu (`projectMenu`) |
| `chat.js` | A chat as a side of a group: its head, transcript pieces (turns, queued messages, activity rows, the running line, task and live cards, tables), the composer, the cards over it, a task's own tab, and the new tab |
| `omnibar.js` | The toolbar row over a page, file or folder: its plain 28px controls, the address field and its suggestions, the words a folder, file or app page reads as, the extensions and Chat |
| `files.js` | Files as a side: its controls on the tab's row, places, the four views, This Mac, its menus and Info, and a file or picture alone in its tab |
| `browser.js` | Pages as a side: the tab strip, the bookmarks bar, the web's start, the Bookmarks page, the star's and ad blocking's cards, the page's menu, and what lies over a page (its question, the hang card, the agent's glow) |
| `places.js` | Apps, Help, What's new and Extensions as page bodies, Apps' rows, and the command menu's rows |
| `compose.js` | Around the composer: chips, the model trigger, the note over the composer, and the + menu |
| `picker.js` | The model picker |
| `overlays.js` | Menus, popovers, dialogs, sheets, toasts, the command menu, a status card, Send feedback |
| `settings.js` | Settings as a page in a tab, and its pages |
| `setup.js` | Setup at a first launch's 1240x840, each step's page, and the app mark |
| `mac.js` | Outside the window: the Mac and the web |
| `pieces.js` | `win`, `card` and `composer` in Studio's look, for a part of frames only (below) |

Tabs, rows and holds are small objects. A tab is `{ chats: true, title }` (a chat), `{ site }` (a `SITES` key), `{ file }` (a `FILES` key), `{ folder: name }`, `{ browser: true }`, `{ apps: true }`, `{ newtab: true }`, `{ notes: true }` or `{ title, icon }`, with `agent: true` on one a task is driving. A chat row (`ROWS`, the side panel's Chats) is `{ title, preview, unread, project, time, day, holds }`, a hold `{ file }`, `{ site }` or `{ app }`. A group row (`GROUPS`, the sidebar) is `{ title, line, name, tab, more, working, unread, ask }`.

## The window (`window.js`)

Measured 2026-12-24 off tg-three-groups, tg-project-sidebar, tg-pinned-group, tg-chat-alone-panel, tg-page-alone-panel, tg-new-tab, tg-narrow-page-float and tg-panel-all-bookmarks. No bar and no rail: the sidebar runs the window's height on the ground with the lights and Search in its top band, the group up fills one card per side, and the side panel stands at the right (8px from the card) or floats over the card. `pc` draws the window on Windows and Linux, read off the code on 2026-12-17: a 32px band over the card with the menu bar at its left and the system's buttons at its right, and Search as the sidebar's first row under it.

| Function | Draws |
| --- | --- |
| `appWindow({ sidebar, body, sides, focused, panel, over, peek, dark, pc })` | The whole window at 1280x800: `sidebar` (`sidebar()`, or `false` for hidden), `body` (one side's inside, in one card) or `sides` (one card each; `[html, { w }]` fixes a width; of two, the one with the keyboard wears a 2px ink line: the last, or the index `focused`, -1 for neither), `panel` (`sidePanel()`), `over` on a layer over everything (a floating panel goes here), `peek` lays the sidebar over the card with a shadow. `pc` is the window on Windows and Linux: no lights, the menu bar and the system's buttons in a 32px band over the card and the panel, and `sidebar({ pc: true })` unless `sidebar` is given |
| `sidebar({ groups, up, hover, pinned, wells, projectsUp, before, after, user, help, foot, pc })` | The 320px sidebar: Search ⌘K in the top band beside the lights (with `pc`, its own row under the 32px band, and Ctrl+K and Ctrl+N for ⌘K and ⌘N), then the Projects row with pinned `wells` under it (nothing with none), the Pinned heading over the first `pinned` groups, a line, New ⌘N, the rest of the groups; at its foot the person (Settings when `user` is `""`), Feedback, History and Help, `help: { dot }` for Help's dot (`"problem"` red). `before`/`after` put a proposal's rows, or an unpinned well, around the groups under New |
| `groupRow(g, { up, hover, well })` | One tab group's row: its first tab's mark and title, the latest line under it, the other tabs' marks at the line's end, Pin and × under the pointer (`hover`). `g` is `{ title, line, name, tab, more, working, unread, ask, pinned, sound, project }`; the group up is a white card, a pinned one wears its filled pin, one whose page plays its speaker. A chat filed under a project wears the project's badge (from `ROWS` by title unless `project` is given; `""` for none), except in a well. A working lead chat shimmers its line; a group name replaces that line with a chip. While any chat in the group works (`working` on `g` or on a chat in `more`), the lead mark is a spinner |
| `projectWell({ project, groups, up, hover, folded, pinned, head })` | A project's well: its tint behind its head (tile, name, caret, pin; the count when `folded`) and its groups. `pinned: false` is the dashed, lighter well of a project unpinned with groups open; `head` shows New Chat's + |
| `projectsHeading({ up })`, `sidebarSlot(label, { cls })` | The Projects row, and an empty place outlined in dashes ("Drop here to pin") |
| `groupPicture({ top, inner })` | The 320px picture beside a row under the pointer, of what picking the group would put up |
| `softKey(k)`, `avatar(name, { size, tint })`, `filledPin(cls)` | A ⌘ key chip, a person's initials mark, the filled push pin |
| `appMenuBar()`, `captionButtons({ dark })` | Off the Mac, what `appWindow({ pc: true })` puts in the band: the menu bar, closed (File, Edit, View, Chat, History, Bookmarks, Tab, Window, Help), 4px down and 6px in; and minimize, maximize and close at the top right, 46px each |
| `sideCard(inner, { w, focused })` | One side's card, rounded 10px, with the keyboard's ink line when `focused` |
| `sidePanel({ body, back, apps, chats, files, web, bookmarks, rest, float, h })` | The 264px side panel: Apps ("Add an app", or `apps` marks as icons), Chats (`chats`), Files (Browse files, then files opened lately and the home folder's places), Web (Browse the web, then `web`, SITES keys), Bookmarks (the bar's folder and the ones off it; `false` for "No bookmarks yet"). Each section shows its heading and first row and the rest of `h` is dealt a row at a time to each in turn, a section cut short counting its whole on its heading. Gray and faint at rest by default (`rest: false` with the pointer on it); `float` floats it over the card (pass as `over`) |
| `panelChats({ rows, search, place, float })`, `panelBookmarks({ bar, rows, float })` | The Chats drill-in (Search chats and the view button, Drafts and Archived, every chat) and the Bookmarks drill-in (the bar's folder open, then the rest) |
| `panelHeading(word, { count })`, `panelChatRow(r)`, `panelPlaceRow(mark, name, { on, end, depth })`, `panelBrowseRow(icon, label)`, `panelSiteRow(key)`, `panelBarRow(count)`, `panelHead(back)`, `panelDeal(room, wants)` | The side panel's pieces, and how its rows are dealt |
| `panelAddRow(label, { icon })` | A row that adds something, or stands in an empty section ("Add an app"): plain muted words after a plus, no outline or fill |
| `tooltip(title, { anchor, side, align, left, top, detail, w })` | A tooltip, or a hover card with `detail` under its title |

## Projects and the group menu (`inbox.js`)

| Function | Draws |
| --- | --- |
| `projectByName(name)` | The `PROJECTS` entry, or a stand-in with the name |
| `projectMark(project, size, { plain })`, `projectWords(project)` | A project's emoji on its tint (`sm` 14, `md` 16, `lg` 44; `plain` without the tint), and its name in its ink |
| `groupMenu({ left, top, lead, title, pinned, project, named, tabs, wells, inWell, up, above, below })` | A tab group's menu from a right click on its row: the lead chat's own items under its `title` (`lead` rows for a page, false for none), then Open in New Window, Duplicate Tab Group, Move to Project (`wells`: false when the sidebar shows no other project), Remove from Project (`inWell`), Pin Tab Group (Pin Project to Sidebar for a group of a project), Name Tab Group once it has `tabs` > 1 or a name, then the Close rows (⇧⌘W on the group `up`). As wide as its longest row. Measured 2026-12-24 off tg-group-row-menu |
| `projectMenu({ left, top, pinned, folded, groups })` | A project's menu from its well's head: New Chat, Collapse or Expand, Edit Project…, Edit Instructions, Show in Files, Unpin from Sidebar, Close Tab Group(s), Delete Project… |

## A chat (`chat.js`)

The head, the composer, a new tab and a reply's words and table measured 2026-12-24 off tg-chat-alone, tg-files-narrow-searched, tg-new-tab and chat-plus-menu; the rest of the transcript, its boxes and the cards over the composer 2026-12-23 beside the running app in both themes. A chat is one side of a tab group; draw a proposal's own transcript through `chatSide({ body })` rather than growing the pieces.

Everything in a transcript but words is one of two things: a box (`cardBox`) or a small gray line (`chatNoteLine`, `activityRow`). Build a new card from `cardBox`, and give a row of your own `data-row` (`message`, `words`, `line`, `box`, `foot`), which sets the space around it.

| Function | Draws |
| --- | --- |
| `chatSide({ title, project, body, working, foot, reply, replyEl, head, close, toggle, panel, stick })` | What fills a chat's side card: head, transcript in its 768px column (`stick: "bottom"` sits it on the composer), a live row naming `working`, `foot` (a card or note over the composer) and the composer (`reply` passes replyBox's options, `false` leaves it out as a task's tab does; `replyEl` replaces it). `panel` says the side panel shows |
| `chatHead(title, { project, right, browser, close, toggle, panel, crumbHover, branched })` | The head: sidebar toggle, the crumb (the project's, or Chats with no `project`) and "/" (a caret under the pointer, `crumbHover`), the title (after the branch mark when `branched`) and caret, then `right`, Browser (none on a split side), New Tab's +, and the gripper and × (`close`, a split side) or Show Side Panel (gone when `panel`) |
| `taskHead(title, { chat, project, close, toggle, panel })`, `taskStatusLine({ when, done, working })` | A task in its own tab, headed like its chat (project, the chat's title, "/", the task), and the line over its messages with Done in or Stop |
| `browserButton`, `runningLine(label, { clock, tasks })` | The head's Browser; what still runs, as the one line a chat ends on |
| `replyBox({ ph, text, chips, model, mark, modelEl, project, above, start, end, working, focus, folded, w, cls })` | The composer: the words over +, the Project chip (`project`: true, or a picked project's name in its tint with ×; its icon alone in a composer under 384px), the model (`""` for none, `modelEl` a modelTrigger in its place), the mic and Send, with `composer`'s options; `folded` is one line with no controls, as under a question card |
| `newTabSide({ text, project, model, modelEl, toggle, close, foot, list, setUp })`, `setUpAppsLine({ apps, words })` | A new tab: back, forward and reload (and the gripper and × at the row's end with `close`, in a split), the faint mark over "How can I help?", the 648px composer with its Project chip (a picked project shows there alone), and under it the line offering apps to set up (`setUp`, on while empty) or `list` |
| `newTabList({ rows, lit, held, engine })` | The list under a group's new tab while something is typed: Start a chat, pages and apps, then Search over the web with ⌘↩ (its ⌘ pressed while `held`) |
| `cardBox({ icon, title, line, end, body, start, buttons, dock, warn, brandIcon, center, cls })`, `CHAT_BOX`, `BOX_RULE`, `FAINT_INK` | The box every card in a chat is, 560px at most (`dock` over the composer, as wide as it): `icon` and `title`, `line` under it, `end` faint at the right, `body`, then `start` at the left and `buttons` at the right, the filled one last. Its surface, the lines drawn on it, and the ink a step under muted, for a part drawn by hand |
| `chatNoteLine(text, { icon })`, `askedLine(question)` | A small gray line after a faint icon: a permission given, a card once it is answered; the question's own line while its card is over the composer |
| `TRANSCRIPT_GAPS` | The space between a transcript's rows by what each one is, for a `flex flex-col gap-4` column; `chatSide` has it already |
| `turnMeta({ when, model, mark })`, `you(text, { queued, label, hover })`, `whenDone(messages, { hover })`, `agent(text)` | Where a turn starts, the person's tinted bubble (`queued` a steer, faded with Queued under it; `hover` its buttons), the messages sent to go once the agent is done (dashed bubbles over Sends when done), the agent's 15px words, slate (`REPLY_INK`) with headings, bold words and links darker (`REPLY_HEAD_INK`) |
| `sentChip(t)`, `sentChips(tabs)` | What went with a sent message, over its bubble at the bubble's size: a tab, or `{ files: [keys] }` for several files as one chip of their icons and "3 items" |
| `chatTable(head, rows, { short })`, `optionsTable(head, rows, { pick, stacked })`, `pickTag` | A reply's table as a framed grid (wrapping cells held to 60ch), and an options table with rules alone, its pick's starred chip, and one record per option when `stacked` |
| `activityRow(label, { icon, live, clock, count, sites, explanation, open, done, failed })`, `workedRow(label, { sites, failed, rows })`, `thinkingRow(clock)` | A line of work; a finished turn folded into one line, with no mark (`rows` opens it on its steps); "Thinking" with its clock |
| `taskCard({ line, title, span, working, waiting, failed, stopped, sites, card })`, `liveCard({ tab, body, title, mark, meta, current, indent })` | A task the chat started, the step it is on over its name (a check once done, the amber warning when it failed), and the live card of the page or file it works on |
| `replyFoot({ took, sources, model, when, rate })`, `fileCards(keys, { size, missing })`, `fileRow(key, { size, missing })`, `fileLine(key)`, `pageRow(site)` | A reply's footer (Copy, Branch and Rate this reply, then its details), the files a reply hands over two across, one of those cards, a file named in a narrow column, a page row |
| `permissionCard({ kind, name, path, reason, more, files, allowedIn })`, `pageWaitCard({ site, title, reason, away })` | The cards over the composer that ask: for a folder (`files` shows Limit access…, as under the pointer), an app or a location (`more` stacked behind it), and for the person to do something on a page, its picture and a filled Show page while it is out of sight, Done filled once it is in view |
| `questionCard({ question, choices, pick, own, many, steps, step, place })`, `answeredCard(rows, { inReply, note })`, `numberKey(n, picked)` | The question card: numbered choices, a row to write your own (`own`), Skip and Send, or Next with `steps`; `many` for several picks, `pick` an index or a list. A question once answered, as `[question, answer, choices]`: every choice under its number, the picks filled, typed words in a row of their own |
| `connectAppCard({ apps, reason, web, waiting })`, `connectedLine({ name, mark })` | The card that asks to connect one app or several, and the line each connected one leaves (a skipped one leaves nothing) |
| `feedbackOffer({ title, reason, sent })`, `suggestAppCard({ name, sent })`, `rateChatCard({ sent })`, `sentNoteLine(text)` | The offers to send feedback, suggest an app and rate the chat, each one line with a check once `sent`; one turned down leaves nothing |
| `messageToSend({ kind, to, address, subject, body, sent, open })` | An email or a prompt for a new chat the agent wrote, with Edit, Copy and Send, and once `sent` (the time) when it went |
| `changesCard({ title, icon, rows, more, undone })` | What the agent saved or changed (memories by default), a row for each, with Undo |
| `replyError({ title, line, actions, details, report })` | A turn that failed: the amber warning, what to do, Send a report and the ways on, the first one filled |
| `workingMark`, `sidebarToggle`, `panelToggle`, `headGlyph(icon, { dim })`, `plusButton`, `micButton`, `replyEnds`, `footTool(icon)` | The breathing dot and the head's and composer's small controls; a 22px icon button beside a bubble or in a reply's footer |

## The toolbar row (`omnibar.js`)

Measured 2026-12-24 off tg-page-alone, tg-page-alone-panel, tg-page-bar, tg-two-pages, tg-web-start, tg-omni-typed, tg-bookmarks-page, file-in-tab, tg-files-wide and tg-files-opened. Every control is a plain 28px glyph; the address field is the one filled box, and Files, a file and an app page say where they are in words with no box.

| Function | Draws |
| --- | --- |
| `toolbarRow(t, { lead, trail, field, controls, extensions, shield, chat, arrows, forward, reload, border })` | The 40px row (ruled under with `border`, the default for a folder): `lead`, back and forward (`forward` false as a narrow row folds it), reload (a page's, or `reload` for a web file's viewer), the field or the words (`field`), `controls` (a screen's own, Files' view, sort and search), a page's extensions (null folds them) and ⋮, Chat (default on for a page, the web's start, a file or folder; false beside a chat), then `trail` |
| `addressField(t, { url, chip, boxed, app, crumbs, fold, inFiles, focus, typed, ph, sound, star, menu, note, end })` | A page's field: its site information (the sliders, or `app`, the chip of the app whose site it is), host quiet and path loud, the tab's `sound` and the star; empty with `focus` for the web's start; `typed` for typing. A folder, a file or an app's `chip` goes to `placeWords`, except `boxed` (the Extensions page), the chip leading the field with the star at its end |
| `placeWords(t, { chip, crumbs, fold, inFiles, star, menu, note })` | Where a tab is in words: Files' blue folder, then the path from its place (the Instrument folder by default) to the folder, or to a file with its mark, or an app page (Help / What’s new as `chip` and `crumbs`), then the star (`null` for none), the place's ⋯ or ⋮ and `note` ("4 versions"). As the row narrows, the folders fold one at a time into ···, then the parent and last the place itself are cut in the middle, as in the app (`fitTrails` runs in the page); `fold` folds them by hand |
| `omniMenu(rows, { anchor, left, top, w, on })`, `searchMark` | The field's suggestions, as `[mark, words, hint, when]`, as wide as the field |
| `bareGlyph(icon, { cls, dim })`, `sideGripper`, `extensionButtons(marks, { shield })`, `shieldMark(on, cls)`, `chatButton`, `barSearchField(ph, { w })`, `starButton(on, { onBar })`, `fieldChip(inner)`, `siteInfoGlyph`, `soundGlyph` | The row's controls and the field's own pieces |

## Files (`files.js`)

Measured 2026-12-24 off tg-files-in-place, tg-files-wide, tg-files-wide-search(-open), tg-files-narrow(-searched), tg-files-more-menu, tg-files-no-sidebar, tg-files-beside-chat, tg-files-opened, tg-files-this-mac, files-table, files-list, files-grid, files-info, files-context-menu, file-in-tab and image-fit. Files has no bar of its own: its view, sort and search go at the end of the tab's toolbar row (toolbarRow's `controls`), folding by the row's width. One tab alone in a side draws no strip.

| Function | Draws |
| --- | --- |
| `filesSide({ crumbs, rows, view, pick, places, search, searched, results, open, preview, w, tabs, active, toggle, end, chat, controls, starred, cloud, body, foot, field, row })` | Files as a side `w` px wide (680 by default): the toolbar row on `crumbs` with Files' controls, the 240px places on their darker shade (from 576px; `places` false hides them) beside the folder in `view` (`table`, `list`, `icons`, `columns`), the status bar with the disk's free space. `search` (true or the words) is a search with the caret, `searched` one the caret left; `preview` a FILES key for the List's preview, or the names of several picked; `pick` a row's index or an array of them; `starred` and `cloud` the names wearing a bookmark's star or a not-downloaded cloud; `chat: false` beside a chat; `end` as sideEnd's |
| `fileSide({ file, crumbs, body, tabs, active, toggle, end, chat, field, row })` | A file in its own tab: the toolbar row, then the file (`body`; `imageView()` for a picture). `row: { arrows: false }` for a file on its own address |
| `filesControls({ view, row, search, searched, open })` | Files' view, sort and search for a row `row` px wide: four view buttons from 800px, a view menu below, the search field from 672px, its icon below, view and sort gone below 512px |
| `thisMacView({ folders, drives, clouds })` | This Mac, as filesSide's `body`: Folders, Drives with their free space, Cloud storage |
| `finderSidebar({ on, places, disks })`, `filesFoot(n, { picked, free })`, `fileThumb(name, { w, h })`, `fileStack(names, { w })`, `fileName(name, { starred, cloud, shown })`, `rowMark(kind)`, `filesPreview({ file, body, several, size })` | The pieces, for a proposal that rearranges them. `fileStack` is up to three files or folders lying on each other, which stand for `several` picked in the preview and in Info |
| `finderTable(rows, { pick, w, fill, results, starred, cloud })`, `finderList(rows, { pick, starred, cloud })`, `finderGrid(rows, { pick, starred, cloud })`, `finderColumns(cols, { preview, starred, cloud })` | The four views; Table keeps the columns a folder `w` px wide fits, and `results` lists search results with their Folder |
| `sortMenu({ sort, up, group, left, top })`, `kindMenu({ kinds, on, left, top })`, `folderMenu({ places, left, top })`, `fileMenu({ app, left, top })`, `fileInfoCard({ file, title, size, where, app, several, kinds, left, top })` | Sort By and Group By, the search's Show only, Files' ⋯, a file's right-click menu, and Info |
| `imageView({ body, size, zoom, at })`, `imageZoomMenu({ fit, left, top })` | A picture fitted in its tab over its size and zoom, and the zoom's menu |

## Pages and the other places (`browser.js`, `places.js`)

`browser.js` measured 2026-12-24 off tg-page-alone, tg-pages-strip-no-sidebar, tg-page-bar, tg-page-more-menu, tg-page-star-card, tg-two-pages, tg-web-start and tg-bookmarks-page.

| Function | Draws |
| --- | --- |
| `pageSide({ tabs, active, url, body, over, bookmarks, toggle, name, end, plus, field, controls, chat, extensions, shield, forward })` | Pages as a side: one page alone has only the toolbar row; two or more add the tab strip. A tab with `sound: true` wears its speaker. `bookmarks` turns the bar on (an object passes its options), `name` leads the strip with the group's name, `body` replaces the page and `over` lies over it, `end` is "panel", "close" (the gripper and ×, for a split side), "none" or HTML |
| `tabStrip({ tabs, active, toggle, name, end })`, `pageTab(t, { on, rule })`, `groupNameChip(name)`, `sideEnd(end)` | The strip, its tabs, and what closes a side's top |
| `bookmarksBar({ items, more, bleeds })` | The bar under the toolbar: Apps, Chats, Files, then bookmarks, » when `more` don't fit, and All Bookmarks |
| `webStart({ recent, frequent, apps, noBookmarks, importFrom })`, `bookmarksPage({ rows })`, `BOOKMARKS_FIELD` | A tab with no page (your apps, the no-bookmarks panel, Frequently visited, Recent pages, or No websites yet, and with `importFrom` Chrome, Microsoft Edge or Brave the offer to import its bookmarks), and the Bookmarks page's outline, each a `body` for pageSide; the Bookmarks page puts `BOOKMARKS_FIELD` and `barSearchField("Search bookmarks")` on its row |
| `pageSection(title, inner, { opens })`, `noBookmarksPanel()` | A start page's shelf on its hairline, and the panel the web's start shows with no bookmarks |
| `starCard({ site, title, name, folder, left, top })`, `adBlockCard({ site, on, blocked, left, top })`, `pageMenu({ left, top, bookmarks, chatPage })` | The star's card, ad blocking's card, and the toolbar's ⋮ menu with Zoom and Open in Safari (`bookmarks` opens its submenu) |
| `pageQuestion({ site, message, leave, keys })`, `pageHang({ site })`, `pageGlow({ waiting, chip })`, `overPage(w, inner)` | What lies over a page, as pageSide's `over`: its own question (`leave` asks before it goes), the card when it stops answering, the agent's glow and pill, and the white card `w` wide the first two are drawn on |
| `pageProblem({ heading, line, code, icon, actions, warning, left })` | A page that didn't load, as pageSide's `body`: what happened, what to do and Chromium's `code`; `warning` for an address that isn't safe |
| `appsPlace({ columns, ai, yours, ready, more, shelves, connected, focus })`, `helpPlace({ version, status, ask, questions, cards, versions })`, `releaseNotes({ versions, yours, ready, fresh })`, `extensionsPlace({ rows, blocking })` | Apps, Help, What's new (inside Help's tab: `field: { chip, crumbs: ["What’s new"] }`) and Extensions as page bodies. Measured 2026-12-24 off apps and help |
| `appRow(mark, name, line, { end, last })`, `appPlate(mark)`, `appColumns(rows, columns, { across })`, `shelfHead(label, all)`, `rowPill(label)`, `iconPile(marks)` | Apps' pieces: a row, an icon on its plate, rows down columns (or a line at a time, `across`), a list's heading, Open or Set up, the pile for "n more" |
| `cmdRow(icon, label, keys, { on, where, time, count, unread, end })`, `cmdMatch(text, word)`, `switchToTab()`, `TAB_GROUP_ICON` | A command menu row (36px: icon at 60%, 13px words, a muted `where`, then `end`, a shortcut, or with `time` a chat's message `count` and time), the words a search found in semibold, the Switch to tab button for `end`, and New Tab Group's icon |

## Overlays, Settings, controls (`overlays.js`, `settings.js`, `controls.js`)

Pass these as `appWindow`'s `over`. A menu, card or tooltip that opens from a control takes `anchor` and sits by it as the app's do, whatever the layout: put `anchor("name")` in the control's class (or wrap a kit piece in `anchored("name", html)`) and pass `{ anchor: "name", side, align }`, `side` bottom (the default), top, right or left and `align` start (the default), center or end. Every piece below with `left` and `top` takes these too. `left` and `top` in the window's pixels are for what opens at the pointer or from nothing, with `free: true`; `check.mjs` names any other overlay that touches nothing.

| Function | Draws |
| --- | --- |
| `menu(items, { anchor, side, align, left, top, free, w })` | Any menu, `w` px wide or `"fit"` for its longest row: `"rule"`, `[icon, label, keys]`, or `{ label, icon, keys, head, dot, check, sub, danger, on, muted }` |
| `popover(inner, { anchor, side, align, left, top, free, w, p })`, `statusCard(title, line, { right, top, extra })` | A popover card; the card a warning pill opens |
| `dialog({ title, line, body, buttons, close, w })`, `sheet(inner, { w, h })`, `scrim(inner, { center })` | A dialog over the dimmed window, a bare sheet, the dimmed ground |
| `alertDialog({ title, line, lead, body, action, tone, w })`, `buttonKeys(keys, { red })`, `leadPicture(lead, { inDialog })` | A question the person must answer (Delete “Pricing”?), its picture (`lead`, HTML, a file kind or a Phosphor name) before its title, Cancel and `action` with their keys; the keys on a button; and the picture a dialog or a toast leads with |
| `toast(title, { line, description, action, keys, cancel, icon, lead, progress, w, older })`, `toastCard(title, opts)` | Toasts in their stack in the top right corner of the window's card, over the tab row (`top` 16 on macOS, 40 with `pc`), dark glass in light mode: a row with only a title, a 380px card with more. `line` names what it happened to beside its picture (`lead`), `description` is a sentence, `action` (with its `keys`) and `cancel` the buttons, `icon` a kind (`success`, `error`, `info`, `warning`, `loading`) or a Phosphor name; `older` stands earlier toasts under it. `toastCard` is one alone |
| `commandMenu({ q, rows, groups, top })` | ⌘K over the window, 640px, a 52px field, the list cut off at 480px: Open tabs (`groups` as their sidebar rows, then All Tabs), Recent chats less the open ones, All chats, This chat, then New Tab Group, New Tab and Settings under a line. `rows` replaces the list: `cmdRow` arrays, `{ group, on }` for a tab group's row, `{ head }` and `"rule"`. Measured 2026-12-20 off tg-cmdk, cmdk-groups, cmdk-search and cmdk-switch-to-tab |
| `feedbackDialog({ comment, picked, chips, reply })` | Send feedback as built: the kind `picked`, the words, what goes along as `chips`, and whether the team may `reply` |
| `settingsSide({ on, body, dev, search, extra, toggle, panel })` | Settings as a side, passed as appWindow's `body`: the row naming the page `on` over a hairline, the 240px tinted sidebar of the search and the pages in labeled groups (`SETTINGS_GROUPS`, `SETTINGS_GROUP_LABELS`), and in a 640px column `body` from `settingsGeneral({ notify })`, `settingsProviders({ signedIn, connected, plan, email, model, modelMark, image, video, keys })`, `settingsPermissions({ answers, reset })`, `settingsMemory()`, or a proposal's own `settingsHead(title) + settingsSection(label, settingsCard([settingsRow(...)]))`. Measured 2026-12-24 off settings and the running app |
| `settingsHead(title, line, { actions })`, `settingsSection(label, inner, { right, line, count })`, `settingsCard(rows)`, `settingsRow({ title, line, icon, end, dim })`, `settingsRowIcon(icon)`, `settingsEmpty(title, line, buttons)`, `settingsButtonRow(title, line, { open })`, `levelSelect(answer)`, `zoomStepper` | Settings' pieces: the serif title, a 15px section label, a white card whose rows are ruled apart, a 56px row with its 28px gray icon tile |
| `button(label, { tone, size, icon, round, caret })`, `buttonGroup(parts, { tone, size })`, `iconButton(icon, { ring, on })` | Buttons: `default`, `brand`, `secondary`, `outline`, `ghost`, `ghost-muted`, `ghost-destructive`, `destructive`, `link`; `size: "compact"` in a chat's boxes, `caret` for a second part that opens other ways to do it. Several joined into one, as `[label, icon]` |
| `toggle(on)`, `checkbox(on)`, `radio(on)`, `segmented(options, on)`, `selectBox(value, { icon, w, sm })`, `textField({ value, ph, focus, h })`, `textArea`, `badge(label, { tone })`, `meter(filled)`, `spinner`, `FIELD_SURFACE` | Form controls: switches, checks and picked radios in the brand teal, fields white with the shadow's ring as their edge (`FIELD_SURFACE`) |

## Composing, the picker, setup

| Function | Draws |
| --- | --- |
| `composerChip(t, { on, x })` | A chip over the composer's words (`on` raised while its side shows it) |
| `modelTrigger(name, { mark, warn, empty })` | The model control: gray, amber with a problem, Add a provider in the brand's ink with none |
| `replyNote(text, { line, action, emphasis, buttons, tone, icon, brandIcon, dismiss })`, `replyNoteButton(label, { emphasis })`, `noProviderNote()`, `trialEndedNote({ changeModel })` | The note over the composer, one of the chat's boxes with its words over its buttons; the no-provider note and the trial-ended note with Change model and Choose a plan. From components |
| `plusMenu({ left, top, w, computer })` | The composer's 288px + menu. Measured 2026-12-24 off chat-plus-menu |
| `modelPicker({ open, held, chosen, list, q, mark, tab })`, `modelCard({ name, mark, by, reads, line, tiles, link })`, `pickerPop`, `pickerCrop`, `PICKER_W`, `PICKER_H` | The model picker at its built 680x520: the composer’s Chat and Images tabs (`tab`, `""` for Settings, which has none), the search (`q`), the connections down the left (`open` the one shown, `held` the one with the model in use, `chosen` its name) and `list` beside them; `modelCard` is what it says of the model under the pointer. Measured 2026-12-24 in the running app |
| `pickerTabs(on)`, `pickerSearch(q, { tab, ph })`, `pickerRail(open, { held, chosen, mark })`, `pickerHead(label)`, `pickerRow(name, { mark, sub, on, levels })`, `pickerAutoRow({ on })`, `pickerAutoOnly({ on, line })`, `pickerNoImages()` | The picker's pieces, for `list`: a heading, a model, Auto's row, Auto alone while it is all Instrument offers, and the Images tab with no model that makes them |
| `pickerNoProvider()`, `PICKER_EMPTY_W` | The picker's 380-wide panel while no AI provider is connected |
| `setupWelcome()`, `setupFolder({ path, line, note, iCloud })`, `setupChooseAI({ waiting, signedIn, passedOnPlan, trialDays, google, subs })`, `setupProviders({ rows })`, `setupSubscriptions({ sub, pick })`, `setupFreeAccount({ plan, waiting })`, `setupModel({ plan, mark, sub, models, pick })`, `setupApps({ here, popular, picked })`, `setupNotifications({ state })`, `setupTheme({ pick })`, `setupAllSet({ name })` | Setup's steps in order, each a whole 1240x840 window (spread `...SETUP` into the frame). Measured 2026-12-24 in a first launch (`scripts/studio-drive boot --purpose <words> --scenario new`), which no snapshot state reaches |
| `setupWin({ body, foot, over })`, `setupPage({ hero, title, sub, body, align, cls })`, `setupFoot({ back, next, skip, tone })`, `setupTerms`, `setupSearch(ph)`, `setupVignette(kind)` (the Sources, folder and bell drawings), `setupButton`, `setupRow`, `setupRows`, `setupRowButton`, `setupPlaceRow`, `setupWebsiteWait(waiting)`, `brandTile`, `brandMark` | Setup's pieces for a page of a proposal's own (a place with its radio, a page's wait on the browser), and the app mark |

## Outside the window (`mac.js`)

These frames are the desktop's size, so a state that uses them spreads `DESKTOP` into itself (`{ title, note, ...DESKTOP, body }`), and the window goes onto the desktop through `placed`, scaled. They are drawn from macOS and a generic browser rather than measured off anything of ours; a page using them says so in its `source` line.

| Function | Draws |
| --- | --- |
| `macDesktop({ bar, windows, dock, over, wallpaper })` | The 1512x982 desktop: wallpaper, menu bar, Dock, `windows` and `over` placed absolutely |
| `placed(html, { left, top, w, h, scale })` | A true-size frame (`appWindow`, `setupWin`, `browserWindow`, `finderWindow`) scaled into place, 0.8 default |
| `menuBar({ app, menus })` | The menu bar, the frontmost app's name and menus, then the status items and clock |
| `dock({ apps, running, mark })`, `macNotification({ title, sub, body, time })` | The Dock and a notification banner |
| `finderWindow({ title, items, pick })`, `contextMenu(items, { left, top })` | The person's own Finder window and the Mac's right-click menu, as opposed to Studio's Files and `menu` |
| `browserWindow({ url, tabs, body })` | Someone else's browser, for the website and anything seen before installing |

## Pieces (`pieces.js` and the skill's)

A part of frames has these besides the kit, each taking what goes inside first and options second. `win`, `card`, `composer` and `bars` are the kit's (`kit/pieces.js`); `bar`, `chip`, `pill`, `crop` and `box` are the skill's neutral ones. A part may define its own under any of these names, and its own wins.

| Function | Draws |
| --- | --- |
| `win(body, { side, top, panel, over, peek, dark })` | The window as `appWindow` draws it, every slot open: `side` in place of the sidebar (`sidebar()` unless given, `""` for none), `top` across the card over `body`, `panel` at the right, `over` on a layer over everything, `peek` the sidebar over the card. `win()` alone is the pricing chat; `win({ body, ... })` works too |
| `card(children, { title, line, icon, end, foot, w, tint })` | A card as the chat draws its own, on `cardBox`: `icon` and `title` head it with `end` at the right, `line` under the title, `foot` for buttons; `tint` for a card at work |
| `composer({ text, ph, chips, above, start, end, working, focus, w, model, mark, project })` | The composer as `replyBox` draws it (the words over +, the model, the mic and Send), with the model at Auto unless given: `text` typed (caret on `focus`) or `ph` waiting, `chips` over the words, `above` inside the box over them, `start` in place of + and the Project chip, `end` in place of the mic and Send, `working` for Stop |
| `bar(children, { end, h, rule })` | A row of controls, `end` against the right edge |
| `chip(label, { cls, icon, on })`, `pill(label, { icon, on, end })` | A small status label; a rounded label a person presses. These two take full icon classes (`icon: "ph-clock"`) |
| `crop(html, { x, y, w, h })` | A `w` by `h` window onto a true-size drawing, for a frame about one control; give the frame the same `w` and `h` |
| `box(cls, children)` | A grey block standing in for a picture or anything incidental, sized by its classes |
| `bars(...widths)` | Grey bars for incidental text, `bars("100%", "62%")`, wrapped in `space-y-2.5` |
