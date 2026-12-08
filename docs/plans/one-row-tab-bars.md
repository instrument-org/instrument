# Plan: one row of plain controls on every tab's bar

Status: done. Steps 1 (the shapes), 2 (where you are, in words), 3 (app pages), 4 (Files in one row), 5 (a file's bar), 6 (the second row), 7 (the task), 8 (the Files preview) and 9 (Extensions) are built.

Every tab's bar today is built from two families that don't match: the 32px bordered boxes in `components/toolbar-control.ts` (back and forward, extensions, downloads, the page ⋮, Files' sort, search and ⋯, a file's ⋮ and versions) and the 28px plain icons the chat's head and a new tab already use. Files adds a second row for view, sort and search, a file viewer adds a toolbar of its own in a third style (`toolbarClassName` in `components/ui/toggle.tsx`), and the Files preview stacks two headers of its own. The design settles all of it on the chat's head, which is the bar the others now match.

## The rules

- **One height, four shapes.** A bar is 40px and everything on it is 28px tall: a plain icon (no fill until hover), a field (the address bar's fill and hairline, the only filled box, for a web address or a search), where you are set in words, and one outlined word button that ends the bar.
- **The outlined word.** Feedback on a chat, and only there (it no longer moves to the pane beside a chat). Chat on a page, Files or a file in a group with no chat. A group with no chat has no Feedback button; Send Feedback stays in the command menu.
- **Where you are, in words.** Everything but a web page and a new tab sets its location like a chat's title: its mark, then the path, muted, with the last name in medium weight. Under the pointer the whole path takes the field's box, a click on a name goes there, and a click elsewhere in the box (or ⌘L) opens the address over it with the full location selected; Escape brings the words back.
- **Separators.** "/" between names everywhere, except a computer path on Windows, which takes "\" as File Explorer writes it. A path starts at the home folder's name, or at a disk's name outside it (`Local Disk (C:)`, `Data (D:)`), as `pathCrumbs` already does. File Info, Settings and the sidebar keep their own separators.
- **The star and the menu follow the path,** since both act on what the path names: star then ⋯ on Files, star then ⋮ on a file. Opening a file elsewhere moves from the address into the file's ⋮ (its usual app first, then Open With). The Bookmarks page has no star.
- **Search is a field with ⌘F,** at the end of the bar, never an icon by default. It folds to its icon only when the side runs out of room, and ⌘F or the icon opens it in that same place, growing left over the controls beside it while it has the cursor.
- **Narrow sides** give up controls in today's order (`tab-row-folds.ts`), each into the ⋮ or ⋯ menu; a search field folds to its icon before the rest. Chat drops its word first, then folds.

## Each kind of tab

- **Web page.** Back, forward and reload as plain icons, the address field, the star and zoom inside the field, then the pinned extensions, the puzzle piece, downloads and ⋮ as plain icons, then Chat. Ad blocking keeps its shield in the bar by default, since blocking can break a site and the shield says it is on; unpinning it from the puzzle menu or the Extensions page puts it in the puzzle menu's first row. With blocking off for every site, a gray crossed shield shows whether it is pinned or not.
- **Files.** One row: the path, star and ⋯, then the four view buttons (one button with a menu where the row is narrow), sort, and the search field. Sort stays out of ⋯ and keeps Group By and Show Hidden Files. Files' second row (`ScreenToolsRow`) goes, and the list gets its 44px back.
- **A file.** The path ending in the file's mark and name, star and ⋮, then "N versions" as a word button when the file has two or more versions, then Chat. The viewer's own controls stay on a second row (below).
- **App pages** (Help, Settings, Bookmarks, History, Keyboard Shortcuts, Apps, an app's page, Extensions, Projects, What's New): back and forward, where you are in words, the star, then + and the panel toggle. No Chat and no Feedback, and reload moves to ⌘R. A page that searches today (Bookmarks, History, Keyboard Shortcuts) moves its search, and its ⋯ where it has one, into the bar, and its own header row goes. Apps keeps its large search under its title: finding an app is what that page is for, so its search leads the page rather than sitting in a bar.
- **A task.** A chat's head: the project, the chat and then the task, with Feedback at the end, and no address, back or forward. "Done in", Stop and the usage move into a line over the transcript. A link from a task opens beside it as its own tab, as a link from a chat does, so a task never builds history.

## The second row over a file

A file viewer keeps a row of its own, which an extension's viewer needs too. It shares the bar's ground with no line between them and uses the same 28px shapes. Left is where you are in the file: the thumbnails toggle, the page, a row or item count, the table. Right is what you do to the view: zoom, then actions (copy, columns, Extract as the outlined word), then search or Filter rows with ⌘F last, wherever the viewer has one. A spreadsheet has no search, so zoom ends its row. As the side narrows, search folds to its icon first, then zoom becomes its percentage with a menu. An extension's viewer draws its row in its own page, so the bridge hands it the row's height, colors and shapes.

The Files preview beside the list gets one row in that look: the file's mark and name with its page at the left, then zoom, search and Open ⌘O. Open With leaves the pane and stays in the list's menu.

## Extensions page

"Show in the row" leaves its spot under Ad blocking's switch. Each extension's row has a pin before its switch, the same pin as the puzzle menu's, filled once pinned.

## Steps

Each step lands on main on its own and leaves every bar working.

1. **The shapes.** Plain 28px icons and the 28px field replace `toolbar-control.ts`'s surfaces in the location row, the page tail, extensions and downloads; the outlined Chat word replaces the chip inside the field; Feedback is drawn only on a chat's side (`group-view.tsx`).
2. **Where you are, in words.** The resting field becomes the path in words with the separators above, the pointer box, and ⌘L over it (`tab-location-row.tsx`, `tab-location.ts`); the star and ⋯ or ⋮ move out of the field after the path; open-with moves into the file's ⋮.
3. **App pages.** The bar above, search moved up into it on Bookmarks, History and Keyboard Shortcuts (Apps keeps its own), and no star on Bookmarks.
4. **Files in one row.** View button, sort and search field move into the bar; `ScreenToolsRow` goes for Files.
5. **A file's bar.** Versions as words from two up, after ⋮.
6. **The second row.** `viewer-toolbar.tsx` and each viewer's order, the data grid's controls, and the fold for narrow sides.
7. **The task.** A chat's head on a task, the status line in the transcript, and links opening as tabs.
8. **The Files preview.** One row.
9. **Extensions.** The pin on each row, ad blocking's row first in the puzzle menu when it is unpinned.
