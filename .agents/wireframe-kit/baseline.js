// The baseline: every surface the kit draws, as the app has it today, one frame each.
// Build it after changing the kit and look at it before drawing a round:
//   node .agents/wireframe-kit/build.mjs .agents/wireframe-kit/baseline.js ~/wireframes/kit-baseline.html
// A proposal starts from one of these frames and changes only what it argues about.
// `measure` names the snapshot library state (snaps/INDEX.md) the frame is drawn after,
// so a frame can be laid beside the app's own page to see where the kit drifted.

const META = {
  title: "Kit baseline: every surface as built",
  line: "Everything the wireframe kit draws as the app ships today: the sidebar and its tab groups, a chat, the new tab, pages and Files inside a group, the side panel, Settings and the overlays, setup, and the Mac and web around the app.",
  source:
    "We drew the window frames with the kit in kit/, trued to the snapshot library's states and the running app (2026-12-24). The chats, files, pages, prices and projects are the kit’s invented pricing scenario; the release notes are 3.1.16’s and those before it. The desktop, menu bar, notification, Finder and website frames come from mac.js, drawn from macOS and a generic browser without measuring.",
  slotH: 300,
};

const D = { w: DESKTOP.w, h: DESKTOP.h };

const chatStates = [
  {
    title: "Chat alone",
    note: "A tab group of one chat: the sidebar with the group up as a white card, the chat's head with its project crumb, the transcript and the composer.",
    measure: "tg-chat-alone",
    body: appWindow({ sidebar: sidebar({ groups: [GROUPS[0]], up: 0 }), body: chatSide({ title: PRICING_TITLE, project: "Pricing", body: pricing(2) }) }),
  },
  {
    title: "Three groups",
    note: "Three chats each alone in a group of their own under Projects and New; the one up is the white card, with Pin and × under the pointer, and a chat filed under a project wears its mark in its corner.",
    measure: "tg-three-groups",
    body: appWindow({ sidebar: sidebar({ groups: [GROUPS[2], GROUPS[1], { ...GROUPS[0], more: [] }], up: 2, hover: 2, wells: [{ project: "Pricing" }, { project: "Security reviews" }] }), body: chatSide({ body: pricing(3) }) }),
  },
  {
    title: "Chat with the side panel",
    note: "The side panel stands at the right, gray until the pointer comes onto it, with Apps, Chats, Files, Web and Bookmarks fit to its height, and the chat's side narrows to make room.",
    measure: "tg-chat-alone-panel",
    body: appWindow({ sidebar: sidebar({ groups: [GROUPS[0]], up: 0, wells: [{ project: "Pricing" }, { project: "Security reviews" }] }), body: chatSide({ body: pricing(2), panel: true }), panel: sidePanel() }),
  },
  {
    title: "Chat on Windows and Linux",
    note: "Off the Mac the window keeps a 32px band over its card: the app's menu bar at its left, the system's minimize, maximize and close at its right, and Search as the sidebar's first row under it. Read off the code, with no snapshot state to lay it beside.",
    body: appWindow({ pc: true, sidebar: sidebar({ pc: true, groups: [GROUPS[0]], up: 0 }), body: chatSide({ body: pricing(2), panel: true }), panel: sidePanel() }),
  },
  {
    title: "Chat running",
    note: "While a turn runs, its latest step shimmers in the transcript and on the sidebar row’s second line.",
    body: appWindow({ sidebar: sidebar({ groups: [{ ...GROUPS[0], line: ROWS[0].step, working: true }, GROUPS[1]], up: 0 }), body: chatSide({ body: pricing(1), working: "Reading plans on zendesk.com" }) }),
  },
  {
    title: "Chat asking",
    note: "A permission card stands over the composer until it is answered.",
    body: appWindow({ sidebar: sidebar({ groups: [{ ...GROUPS[0], line: "Can Instrument use this folder?", ask: true }], up: 0 }), body: chatSide({ body: pricing(1), foot: permissionCard() }) }),
  },
  {
    title: "New tab",
    note: "⌘N opens a group on a new tab: the faint mark, How can I help?, the composer with its Project chip, and under it a quiet line offering the apps left to set up.",
    measure: "tg-new-tab",
    body: appWindow({ sidebar: sidebar({ groups: [{ title: "New Tab", tab: { newtab: true } }, GROUPS[0]], up: 0, wells: [{ project: "Pricing" }, { project: "Security reviews" }] }), body: newTabSide(), panel: sidePanel({ bookmarks: false }) }),
  },
  {
    title: "New tab in a project",
    note: "A project picked from the Project chip shows on the chip alone, in the project's tint with its ×.",
    body: appWindow({ sidebar: sidebar({ groups: [{ title: "New Tab", tab: { newtab: true } }, GROUPS[0]], up: 0 }), body: newTabSide({ project: "Pricing" }) }),
  },
  {
    title: "New tab, typing",
    note: "Typing in a group's new tab lists Start a chat, then pages and apps, over the line that searches the web; holding ⌘ lights that line with its ⌘ pressed.",
    body: appWindow({ sidebar: sidebar({ groups: [{ title: "New Tab", tab: { newtab: true } }, GROUPS[0]], up: 0 }), body: newTabSide({ text: "zendesk pricing", list: newTabList({ held: true }) }) }),
  },
  {
    title: "Tab group menu",
    note: "Right-clicking a group's row opens its menu: first the lead chat's own items under its title, then the group's: new window, duplicate, move to a project, pin, and the four ways to close.",
    measure: "tg-group-row-menu",
    body: appWindow({ sidebar: sidebar({ groups: [GROUPS[2], GROUPS[1], GROUPS[0]], up: 2, hover: 1 }), body: chatSide({ body: pricing(3) }), over: groupMenu({ top: 174, wells: false }) }),
  },
  {
    title: "Pinned group",
    note: "A pinned group stands under the Pinned heading above the line and New, wearing its pin at rest and no ×.",
    measure: "tg-pinned-group",
    body: appWindow({ sidebar: sidebar({ groups: [GROUPS[1], GROUPS[2], { ...GROUPS[0], more: [] }], pinned: 1, up: 2, hover: 2, wells: [{ project: "Pricing" }, { project: "Security reviews" }] }), body: chatSide({ body: pricing(3) }) }),
  },
  {
    title: "Project wells",
    note: "A pinned project is a well under Projects holding its own groups, its head folding them; the project's menu opens on its head.",
    measure: "tg-project-sidebar",
    body: appWindow({
      sidebar: sidebar({
        groups: [GROUPS[2]],
        up: -1,
        wells: [
          { project: "Pricing", groups: [{ ...GROUPS[0], more: [] }], up: 0 },
          { project: "Security reviews", groups: [GROUPS[1]], folded: true },
        ],
      }),
      body: chatSide({ body: pricing(3) }),
      over: projectMenu({ left: 120, top: 150 }),
    }),
  },
  {
    title: "Side panel bookmarks",
    note: "The panel's Bookmarks heading opens every bookmark in the panel: Back and the list's name in its head, the bar's folder open over its own.",
    measure: "tg-panel-all-bookmarks",
    body: appWindow({ sidebar: sidebar({ groups: [{ title: "New Tab", tab: { newtab: true } }, GROUPS[0]], up: 0 }), body: newTabSide(), panel: panelBookmarks() }),
  },
  {
    title: "Side panel floating",
    note: "In a window with no room beside the group, the side panel floats over the card's far edge.",
    measure: "tg-narrow-page-float",
    w: 900,
    h: 720,
    body: appWindow({ sidebar: sidebar({ groups: [{ title: "Intercom Pricing | Plans for every team size", line: "intercom.com", tab: { site: "intercom" }, sound: true }, GROUPS[0]], wells: [{ project: "Pricing" }, { project: "Security reviews" }] }), body: pageSide({ tabs: [{ site: "intercom" }], toggle: true, field: { star: true } }), over: sidePanel({ float: true }) }),
  },
  {
    title: "Composer + menu",
    note: "The composer's + opens Browser and This Mac, the attach actions, then Apps and Skills with the keys that name one without the menu.",
    measure: "chat-plus-menu",
    body: appWindow({ sidebar: sidebar({ groups: [GROUPS[0]], up: 0 }), body: chatSide({ body: pricing(2) }), over: plusMenu({ left: 440, top: 488 }) }),
  },
  {
    title: "Waiting messages",
    note: "A message sent with Return while the agent works is faded with Queued under it until its next step; one sent with ⇧⌘↩ waits at the chat's end in a dashed bubble over Sends when done. The chat ends on one line for what still runs.",
    body: appWindow({
      sidebar: sidebar({ groups: [{ ...GROUPS[0], working: true }], up: 0 }),
      body: chatSide({
        stick: "bottom",
        reply: { working: true },
        body:
          turnMeta() +
          you("How does our pricing compare with Zendesk, Intercom and Freshdesk?") +
          agent("I'll line up each one's list prices against our plans, per agent per month and billed annually, for a 10-agent team.") +
          taskCard({ sites: ["zendesk"] }) +
          you("Add Help Scout too.", { queued: true, hover: true }) +
          runningLine("1 task running", { clock: "1m 8s" }) +
          whenDone(["Then draft a short note for the team."]),
      }),
    }),
  },
  {
    title: "Chat tables",
    note: "A reply's table is a grid in a hairline frame, each wrapping cell held to 60ch; an options table has rules alone and marks its pick with a starred chip, and stacks one record per option in a narrow column.",
    body: appWindow({
      body: chatSide({
        stick: "bottom",
        body:
          agent("At 10 agents, billed annually:") +
          chatTable(["Plan", "Per agent", "10 agents", "What sets it apart"], [["Our Team", "$49", "$490", "Shared inbox, help center and reports"], ["Zendesk Suite Team", "$55", "$550", "AI agents billed per resolution past the first 50"], ["Freshdesk Pro", "$49", "$490", "Custom roles and round robin assignment"]], { short: [0, 1, 2] }) +
          agent("Where to set our Growth plan:") +
          optionsTable(["Option", "Price", "Against Zendesk"], [["Hold at $79", "$790 a month", "11% under"], ["Raise to $85", "$850 a month", "4% under"], ["Raise to $89", "$890 a month", "Level"]], { pick: 1 }),
      }),
    }),
  },
  {
    title: "Options stacked",
    note: "In a narrow column an options table becomes one record per option: its name over each value beside its column's name.",
    w: 560,
    h: 520,
    body: `<div class="h-full bg-background p-6">${optionsTable(["Option", "Price", "Against Zendesk"], [["Hold at $79", "$790 a month", "11% under"], ["Raise to $85", "$850 a month", "4% under"], ["Raise to $89", "$890 a month", "Level"]], { pick: 1, stacked: true })}</div>`,
  },
  {
    title: "Task in its tab",
    note: "A task opened in its own tab is headed like its chat: the project, the chat's title, then the task, with Browser at the end and when it started over its messages.",
    body: appWindow({
      sidebar: sidebar({ groups: [GROUPS[0]], up: 0 }),
      body: chatSide({
        head: taskHead(),
        reply: false,
        body: taskStatusLine({ working: "42s" }) + you("Read the pricing pages of Zendesk, Intercom and Freshdesk and note every tier.") + activityRow("Reading plans on zendesk.com", { live: true, sites: ["zendesk"] }),
      }),
    }),
  },
  {
    title: "No AI provider",
    note: "With nothing connected, a quiet note over the composer offers the first provider, and the model control says Add a provider.",
    body: appWindow({ sidebar: sidebar({ groups: [{ title: "New Tab", tab: { newtab: true } }], up: 0 }), body: newTabSide({ foot: noProviderNote(), modelEl: modelTrigger("", { empty: true }) }) }),
  },
];

// Baseline frames for browser.js, omnibar.js, files.js and places.js (Fork B), to merge
// into baseline.js's `states`. Each `measure` names the snapshot state it ghosts.
// A chat side beside a page uses chatSide() from chat.js (Fork A).

const PRICING_PAGES = [{ site: "zendesk" }, { site: "intercom" }, { site: "g2" }];

const pageStates = [
  {
    title: "Pages in a group",
    note: "Three pages in one group with the sidebar hidden: the strip over the toolbar, the one up raised white with its ×, the side panel toggle at the strip's end.",
    measure: "tg-pages-strip-no-sidebar",
    body: appWindow({ sidebar: false, body: pageSide({ tabs: PRICING_PAGES, active: 2, toggle: true, url: "g2.com/categories/help-desk" }) }),
  },
  {
    title: "Named group",
    note: "A group named from its row's Name Tab Group leads its strip with the name's chip.",
    measure: "tg-named-strip-no-sidebar",
    body: appWindow({ sidebar: false, body: pageSide({ tabs: PRICING_PAGES, active: 2, toggle: true, name: "Competitor pricing", url: "g2.com/categories/help-desk" }) }),
  },
  {
    title: "Page alone",
    note: "One page alone has no strip: its toolbar is the card's top, the sidebar toggle before it, then plain 28px controls, the field with the app's chip, the tab's sound and the star, ad blocking, extensions, ⋮, Chat, New Tab and the side panel toggle. Its group's row wears the speaker too.",
    measure: "tg-page-alone",
    body: appWindow({ sidebar: sidebar({ groups: [{ title: "Intercom Pricing | Plans for every team size", line: "intercom.com", tab: { site: "intercom" }, sound: true }, GROUPS[0]], wells: [{ project: "Pricing" }, { project: "Security reviews" }] }), body: pageSide({ tabs: [{ site: "intercom", sound: true }], toggle: true, field: { star: true, app: `${SITES.intercom.mark("size-3.5 text-[7px]")}Intercom` } }) }),
  },
  {
    title: "Pages beside the chat",
    note: "Pages open beside the chat as a second side with its own strip, the gripper and × ending each side's top and no Chat on the row, the shield folded at this width, and the bookmarks bar under the toolbar when it is on.",
    measure: "tg-page-bar",
    body: appWindow({
      sides: [[chatSide({ close: true }), { w: 360 }], pageSide({ tabs: [{ site: "zendesk" }, { site: "intercom", sound: true }], active: 1, bookmarks: { items: BAR_BOOKMARKS.slice(0, 1), more: true }, end: "close", chat: false, shield: false, field: { star: true, app: SITES.intercom.mark("size-3.5 text-[7px]") } })],
    }),
  },
  {
    title: "Page menu",
    note: "The toolbar's ⋮ with Bookmarks out: bookmark this tab or all of them, the bar, the manager, then the bar's own bookmarks.",
    measure: "tg-page-more-menu",
    body: appWindow({
      sides: [[chatSide({ close: true }), { w: 360 }], pageSide({ tabs: [{ site: "zendesk" }, { site: "intercom", sound: true }], active: 1, end: "close", chat: false, shield: false, field: { star: true, app: SITES.intercom.mark("size-3.5 text-[7px]") } })],
      over: pageMenu({ bookmarks: true }),
    }),
  },
  {
    title: "Bookmark card",
    note: "The star opens the bookmark's card under it: its name, its folder, Remove and Done.",
    measure: "tg-page-star-card",
    body: appWindow({ body: pageSide({ tabs: [{ site: "intercom", sound: true }], toggle: true, end: "none", field: { star: true, app: SITES.intercom.mark("size-3.5 text-[7px]") } }), panel: sidePanel(), over: starCard() }),
  },
  {
    title: "Ad blocking card",
    note: "Ad blocking's shield opens its card: the site's switch, what it blocked on the page, and its settings.",
    body: appWindow({ body: pageSide({ tabs: [{ site: "intercom", sound: true }], toggle: true, end: "none", field: { star: true, app: SITES.intercom.mark("size-3.5 text-[7px]") } }), panel: sidePanel(), over: adBlockCard() }),
  },
  {
    title: "Two pages split",
    note: "Two pages side by side, each its own toolbar with no strip; the narrow right one folds forward and the extensions.",
    measure: "tg-two-pages",
    body: appWindow({
      sides: [
        [pageSide({ tabs: [{ site: "zendesk" }], toggle: true, end: "close", chat: false, shield: false, field: { star: true } }), { w: 584 }],
        pageSide({ tabs: [{ site: "intercom", sound: true }], end: "close", plus: false, chat: false, extensions: null, forward: false, field: { star: null, app: SITES.intercom.mark("size-3.5 text-[7px]") } }),
      ],
    }),
  },
  {
    title: "Page asks before leaving",
    note: "A page that asks before it goes puts its question over itself; Leave Page names the close keys that leave on a second press.",
    body: appWindow({ body: pageSide({ tabs: [{ site: "intercom" }], toggle: true, field: { star: true, app: SITES.intercom.mark("size-3.5 text-[7px]") }, over: pageQuestion({ leave: true }) }) }),
  },
  {
    title: "Page not responding",
    note: "A page that stops answering has our question over it: Wait, or Reload and lose what was typed on it.",
    body: appWindow({ body: pageSide({ tabs: [{ site: "zendesk" }], toggle: true, field: { star: true }, over: pageHang({ site: "zendesk.com" }) }) }),
  },
  {
    title: "Page didn’t load",
    note: "A page that can’t be shown leaves the tab to a column on the address field’s edge: what happened, the browser’s code for it, then Reload and Send feedback.",
    body: appWindow({ body: pageSide({ tabs: [{ site: "intercom" }], toggle: true, field: { star: true, app: SITES.intercom.mark("size-3.5 text-[7px]") }, body: pageProblem() }) }),
  },
  {
    title: "Agent using a page",
    note: "While a chat's turn uses the page, the page glows at its edges and a pill at its foot says so, its × handing the page back.",
    body: appWindow({ sides: [[chatSide({ close: true, working: "Reading plans on intercom.com" }), { w: 360 }], pageSide({ tabs: [{ site: "zendesk" }, { site: "intercom", agent: true }], active: 1, end: "close", chat: false, shield: false, field: { star: true, app: SITES.intercom.mark("size-3.5 text-[7px]") }, over: pageGlow() })] }),
  },
  {
    title: "Typing an address",
    note: "Typing into the field lists a web search first, then the bookmarks and history that match, a visit's time at its row's end, then search suggestions, in a list as wide as the field.",
    measure: "tg-omni-typed",
    body: appWindow({
      sidebar: sidebar({ groups: [{ title: "Intercom Pricing | Plans for every team size", line: "intercom.com", tab: { site: "intercom" } }, GROUPS[0]], wells: [{ project: "Pricing" }, { project: "Security reviews" }] }),
      body: pageSide({ tabs: [{ site: "intercom" }], toggle: true, field: { typed: "pricing", star: true } }),
      over: omniMenu(
        [
          [searchMark, "Search the web for “pricing”"],
          [SITES.zendesk.mark(), "Zendesk <b>pricing</b>", "zendesk.com/<b>pricing</b>"],
          [SITES.intercom.mark(), "Intercom <b>pricing</b>", "intercom.com/<b>pricing</b>", "< 1 minute ago"],
          [SITES.notion.mark(), "Notion <b>pricing</b>", "notion.so/<b>pricing</b>"],
          [SITES.freshdesk.mark(), "Freshdesk <b>pricing</b>", "freshworks.com/freshdesk/<b>pricing</b>"],
          [searchMark, "pricing analyst"],
          [searchMark, "pricing strategy"],
          [searchMark, "pricing chart"],
        ],
        { left: 463, top: 48, w: 560, on: 4 },
      ),
    }),
  },
  {
    title: "Web start",
    note: "A tab with no page: no reload, the empty field taking the caret, Chat at the row's end, the bookmarks bar on the page's ground, and Recent pages; your apps lead it once you have some, and frequently visited sites come before Recent pages.",
    measure: "tg-web-start",
    body: appWindow({ sidebar: sidebar({ groups: [{ title: "Browser", tab: { browser: true } }, GROUPS[0]], up: 0, wells: [{ project: "Pricing" }, { project: "Security reviews" }] }), body: pageSide({ tabs: [{ browser: true, title: "Browser" }], toggle: true, end: "none", bookmarks: { items: BAR_BOOKMARKS.slice(0, 2), more: true }, field: { focus: true }, body: webStart({ recent: ["intercom", "zendesk"], importFrom: "Chrome" }) }), panel: sidePanel() }),
  },
  {
    title: "Bookmarks page",
    note: "The bookmark manager in a tab: its name, ⋯ and Search bookmarks on the tab's row, then every bookmark as an outline in one card.",
    measure: "tg-bookmarks-page",
    body: appWindow({ sidebar: sidebar({ groups: [{ title: "Bookmarks", line: "7 saved", tab: { title: "Bookmarks", icon: `<i class="ph ph-bookmarks-simple text-[15px]"></i>` } }, GROUPS[0]], up: 0, wells: [{ project: "Pricing" }, { project: "Security reviews" }] }), body: pageSide({ tabs: [{ title: "Bookmarks", icon: `<i class="ph ph-bookmarks-simple text-[15px]"></i>` }], toggle: true, end: "none", body: bookmarksPage(), field: BOOKMARKS_FIELD, controls: barSearchField("Search bookmarks") }), panel: sidePanel() }),
  },
  {
    title: "Files in a tab",
    note: "Files alone in its group: its path in words on the tab's row, then view, sort, the search field and Chat at the row's end, the places on their darker shade, and the count with the disk's free space at the foot.",
    measure: "tg-files-in-place",
    body: appWindow({ body: filesSide({ toggle: true, end: "none" }), panel: sidePanel() }),
  },
  {
    title: "Files in Table",
    note: "Table drops the columns the folder is too narrow for, here Size and Kind. The picked row is the brand's green.",
    measure: "files-table",
    body: appWindow({ body: filesSide({ toggle: true, end: "none", pick: 6 }), panel: sidePanel() }),
  },
  {
    title: "Files in List",
    note: "List: a file's picture and title over its name, the time at the right.",
    measure: "files-list",
    body: appWindow({ body: filesSide({ toggle: true, end: "none", view: "list", pick: 6 }), panel: sidePanel() }),
  },
  {
    title: "Files in List with the preview",
    note: "With the places hidden the folder is wide enough for the List's preview: the rows keep 340px and the picked file fills the rest under its name and Open. A bookmarked file has a star before its name, and one still in iCloud a cloud after it.",
    body: appWindow({ body: filesSide({ toggle: true, end: "none", view: "list", pick: 6, places: false, preview: "comparison", w: 944, starred: ["pricing-comparison.html"], cloud: ["demo-page.html"] }) }),
  },
  {
    title: "Several files picked",
    note: "Several picked at once show as a stack of what they are over how many and how large. The Info card says the same small, with their kinds and the folder they share.",
    body: appWindow({
      body: filesSide({ toggle: true, end: "none", view: "list", pick: [3, 4, 6], places: false, preview: ["pricing-comparison.html", "competitor-prices.csv", "comparison-index.html"], w: 944 }),
      over: fileInfoCard({ several: ["pricing-comparison.html", "competitor-prices.csv", "comparison-index.html"], size: "120 KB in all", free: true, left: 345, top: 536 }),
    }),
  },
  {
    title: "Files in Grid",
    note: "Grid: tiles of pictures and folders, the picked name on the brand's green.",
    measure: "files-grid",
    body: appWindow({ body: filesSide({ toggle: true, end: "none", view: "icons", pick: 6 }), panel: sidePanel() }),
  },
  {
    title: "Files search",
    note: "The search field with the caret and nothing typed lists Show only, the kinds to narrow to.",
    measure: "tg-files-wide-search-open",
    body: appWindow({ body: filesSide({ toggle: true, end: "none", search: true }), panel: sidePanel(), over: kindMenu({ left: 734, top: 47 }) }),
  },
  {
    title: "Files search results",
    note: "Search results list every match under the folder with the folder each is in, and the foot counts them alone.",
    measure: "tg-files-wide-search",
    body: appWindow({ body: filesSide({ toggle: true, end: "none", search: "pricing" }), panel: sidePanel() }),
  },
  {
    title: "Files ⋯ menu",
    note: "Files' ⋯ with nothing picked: New Folder, Open in Finder and Open With, then Hide Sidebar.",
    measure: "tg-files-more-menu",
    body: appWindow({ body: filesSide({ toggle: true, end: "none" }), panel: sidePanel(), over: folderMenu({ left: 424, top: 46 }) }),
  },
  {
    title: "Files context menu",
    note: "A file's right-click menu: the ways to open it, Move to Trash, the edits, then Add to Bookmarks, Copy Path and Share.",
    measure: "files-context-menu",
    body: appWindow({ body: filesSide({ toggle: true, end: "none", pick: 6 }), panel: sidePanel(), over: fileMenu({ left: 758, top: 224 }) }),
  },
  {
    title: "Files Info",
    note: "Info (⌘I) opens a card over the folder: the file's title, size, where it is, its dates and the app it opens with.",
    measure: "files-info",
    body: appWindow({ body: filesSide({ toggle: true, end: "none", pick: 6 }), panel: sidePanel(), over: fileInfoCard({ left: 700, top: 96 }) }),
  },
  {
    title: "Files beside the chat",
    note: "Beside a chat, Files has no Chat, and its row folds the search to its icon.",
    measure: "tg-files-beside-chat",
    body: appWindow({ sides: [[chatSide({ close: true }), { w: 362 }], [filesSide({ end: "close", chat: false, w: 578 }), { w: 578 }]] }),
  },
  {
    title: "Files narrow, searched",
    note: "A search the caret left, in a row too narrow for the field, folds to a button that names it while its results stay.",
    measure: "tg-files-narrow-searched",
    body: appWindow({ sides: [[filesSide({ toggle: true, searched: "pricing", end: "close", chat: false, w: 577 }), { w: 577 }], [newTabSide({ toggle: false, close: true }), { w: 362 }]] }),
  },
  {
    title: "File opened from Files",
    note: "A double-click opens the file on a new side, and Files keeps the left. Below 512px of row Files' view and sort are in its ⋯.",
    measure: "tg-files-opened",
    body: appWindow({
      sides: [
        [filesSide({ toggle: true, pick: 6, end: "close", chat: false, w: 470, row: { forward: false } }), { w: 470 }],
        [fileSide({ file: "comparison", crumbs: ["Instrument", "pricing-comparison.html"], end: "close", chat: false, field: { fold: 2 }, row: { forward: false, reload: true } }), { w: 470 }],
      ],
    }),
  },
  {
    title: "This Mac",
    note: "This Mac, where Browse files lands: Folders, Drives with the space each has free, and Cloud storage.",
    measure: "tg-files-this-mac",
    body: appWindow({ body: filesSide({ toggle: true, end: "none", crumbs: ["This Mac"], controls: false, field: { menu: null, star: null }, body: thisMacView(), foot: "" }), panel: sidePanel() }),
  },
  {
    title: "File in a tab",
    note: "A file on its own address: its path in words, the star and its ⋮, then the file, with no bar between.",
    measure: "file-in-tab",
    body: appWindow({ body: fileSide({ file: "comparison", crumbs: ["Instrument", "pricing-comparison.html"], toggle: true, end: "none", field: { inFiles: false }, row: { reload: true } }), panel: sidePanel() }),
  },
  {
    title: "Picture in a tab",
    note: "A picture fits its side on a faint ground, over a foot with its size and zoom.",
    measure: "image-fit",
    body: appWindow({ body: fileSide({ file: "screenshot", toggle: true, end: "none", crumbs: ["mac-user", "Documents", "Marketing", "Website", "Screenshots", "harbor-desk-pricing.png"], body: imageView() }), panel: sidePanel() }),
  },
  {
    title: "Apps",
    note: "Apps alone in its group beside the side panel: the search leads, two across, and the Ready to set up card on its own ground, its rows laid across.",
    measure: "apps",
    body: appWindow({
      sidebar: sidebar({ groups: [{ title: "Apps", line: "All", tab: { apps: true } }], up: 0 }),
      body: pageSide({ tabs: [{ apps: true, title: "Apps" }], toggle: true, end: "none", body: appsPlace(), field: { chip: `<i class="ph ph-shapes text-[14px]"></i>Apps` } }),
      panel: sidePanel(),
    }),
  },
  {
    title: "Help",
    note: "Help alone in its group: ask about the app or press a starter question, reach the team, and the latest release notes as cards.",
    measure: "help",
    body: appWindow({
      sidebar: sidebar({ groups: [{ title: "Help", line: "Version 3.1.16", tab: { icon: `<i class="ph ph-question text-[15px]"></i>` } }], up: 0 }),
      body: pageSide({ tabs: [{ title: "Help", icon: `<i class="ph ph-question text-[15px]"></i>` }], toggle: true, end: "none", body: helpPlace(), field: { chip: `<i class="ph ph-question text-[14px]"></i>Help`, star: false } }),
      panel: sidePanel(),
    }),
  },
  {
    title: "What's new",
    note: "The release notes, a page inside Help's tab.",
    body: appWindow({ body: pageSide({ tabs: [{ newtab: true, title: "New Tab" }, { title: "Help", icon: `<i class="ph ph-question text-[15px]"></i>` }], active: 1, toggle: true, body: releaseNotes(), field: { chip: `<i class="ph ph-question text-[14px]"></i>Help`, crumbs: ["What’s new"] } }) }),
  },
  {
    title: "Extensions",
    note: "Extensions as a tab: ad blocking built in, then each extension with its pin and switch.",
    body: appWindow({ body: pageSide({ tabs: [{ newtab: true, title: "New Tab" }, { title: "Extensions", icon: `<i class="ph ph-puzzle-piece text-[15px]"></i>` }], active: 1, toggle: true, body: extensionsPlace(), field: { chip: `<i class="ph ph-puzzle-piece text-[14px]"></i>Extensions`, boxed: true } }) }),
  },
];

const states = [
  ...chatStates,
  ...pageStates,
  {
    title: "Settings",
    note: "Settings opens as a page in a tab: the search and its pages in labeled groups down a tinted sidebar, and each page's serif title over sections of white cards whose rows are ruled apart.",
    measure: "settings",
    body: appWindow({ sidebar: sidebar({ groups: [{ title: "Settings", line: "General", tab: { title: "Settings", icon: `<i class="ph ph-gear text-[15px]"></i>` } }, GROUPS[0]], up: 0 }), body: settingsSide() }),
  },
  {
    title: "Settings providers",
    note: "AI providers opens on the default model, then Subscriptions (Instrument, then the paid AI subscriptions someone brings) and API keys. Drawn from providers-section.tsx; no snapshot state reaches it.",
    body: appWindow({ sidebar: sidebar({ groups: [{ title: "Settings", line: "AI providers", tab: { title: "Settings", icon: `<i class="ph ph-gear text-[15px]"></i>` } }, GROUPS[0]], up: 0 }), body: settingsSide({ on: "AI providers", body: settingsProviders() }) }),
  },
  {
    title: "Settings permissions",
    note: "Permissions lists each folder with how Instrument answers when a chat asks for it, then apps and location. Drawn from permissions-section.tsx; no snapshot state reaches it.",
    body: appWindow({ sidebar: sidebar({ groups: [{ title: "Settings", line: "Permissions", tab: { title: "Settings", icon: `<i class="ph ph-gear text-[15px]"></i>` } }, GROUPS[0]], up: 0 }), body: settingsSide({ on: "Permissions", body: settingsPermissions() }) }),
  },
  {
    title: "Settings memory",
    note: "Memory with nothing in it offers to bring in what another AI already knows. Drawn from memory-section.tsx; no snapshot state reaches it.",
    body: appWindow({ sidebar: sidebar({ groups: [{ title: "Settings", line: "Memory", tab: { title: "Settings", icon: `<i class="ph ph-gear text-[15px]"></i>` } }, GROUPS[0]], up: 0 }), body: settingsSide({ on: "Memory", body: settingsMemory() }) }),
  },
  {
    title: "Send feedback",
    note: "Feedback takes a kind, a note and pictures in one field, with everything that goes with it as chips that open to read and come off.",
    measure: "feedback",
    body: appWindow({ body: chatSide({ working: "Reading plans on zendesk.com" }), over: feedbackDialog() }),
  },
  {
    title: "Question and toasts",
    note: "A question over the dimmed window shows what it asks about beside its title, and toasts in the top right corner name what just happened, the newest on top.",
    body: appWindow({
      body: chatSide({ working: "Reading plans on zendesk.com" }),
      over:
        alertDialog({ title: "Stop and delete the chat?", line: `Deleting “${PRICING_TITLE}” stops what it’s working on.`, lead: "chat-circle", action: "Stop and Delete" }) +
        toast("Moved to Trash", {
          lead: "csv",
          line: "competitor-prices.csv",
          action: "Undo",
          keys: "⌘Z",
          older: [
            ["Couldn’t open the file", { icon: "error", line: "q3-board-update.md", description: "Close it in the other app first.", action: "Try again" }],
            ["Copied", { icon: "success", line: "pricing-comparison.html", row: true }],
          ],
        }),
    }),
  },
  {
    title: "Command menu",
    note: "⌘K over the chat: All Tabs, recent chats, what this chat offers, then the window's commands, the list cut off where it scrolls.",
    measure: "tg-cmdk",
    body: appWindow({ sidebar: sidebar({ groups: [GROUPS[0]], up: 0 }), body: chatSide({ title: PRICING_TITLE, project: "Pricing", body: pricing(2) }), over: commandMenu() }),
  },
  {
    title: "Command menu: other groups open",
    note: "⌘K with the window's other tab groups open: each under Open tabs as its sidebar row, then All Tabs, and only the chats no group has open under Recent chats.",
    measure: "cmdk-groups",
    body: appWindow({
      sidebar: sidebar({ groups: [GROUPS[1], GROUPS[2], GROUPS[0]], pinned: 1, up: 2 }),
      body: chatSide({ title: PRICING_TITLE, project: "Pricing", body: pricing(2) }),
      over: commandMenu({ groups: [GROUPS[1], GROUPS[2]] }),
    }),
  },
  {
    title: "Task working",
    note: "A task the chat started is a box in the transcript: the working mark, its step shimmering over its name, how long it has run, and its live card under it showing the page it's on.",
    body: appWindow({
      body:
        chatSide({
          project: "Pricing",
          stick: "bottom",
          body:
            turnMeta() +
            you("How does our pricing compare with Zendesk, Intercom and Freshdesk?") +
            activityRow("Opened our plans page", { icon: "globe", sites: ["g2"] }) +
            agent("I'll line up each one's list prices against our plans, per agent per month and billed annually, for a 10-agent team.") +
            taskCard({ sites: ["zendesk"], card: liveCard({ tab: { site: "zendesk" }, meta: "0:42" }) }),
        }),
    }),
  },
  {
    title: "Turn finished",
    note: "Once a turn is done its work folds into one line with no mark, the task's box wears a check, the files stand two across under the reply, and its footer says how long it took and what it read.",
    body: appWindow({
      body:
        chatSide({
          project: "Pricing",
          stick: "bottom",
          body:
            turnMeta() +
            you("How does our pricing compare with Zendesk, Intercom and Freshdesk?") +
            workedRow("Worked for 4m", { sites: ["zendesk", "intercom", "freshdesk"] }) +
            taskCard({ working: false, line: "Noted every tier on three pricing pages", span: "3m" }) +
            agent("The comparison is ready: at 10 agents our Team plan is 18% under Zendesk Suite Team and 8% under Freshdesk Pro. Intercom looks cheaper per seat, but its AI agent bills per resolution.") +
            fileCards(["comparison", "prices"]) +
            replyFoot({ took: "4m 12s", sources: ["zendesk", "intercom", "freshdesk"] }),
        }),
    }),
  },
  {
    title: "Permission card",
    note: "When the agent needs a folder, it asks on a card over the reply box: the folder in an outlined row, Remember for every chat at the left and Allow at the right. The cards waiting behind it stack under it.",
    body: appWindow({ body: chatSide({ foot: permissionCard({ more: 2, reason: "So I can read last quarter’s price sheet.", allowedIn: 3 }) }) }),
  },
  {
    title: "Permission card, a location",
    note: "Asked for a location, the card names the place it would share and says where the estimate comes from; an app’s has the app’s icon and name.",
    body: appWindow({ body: chatSide({ foot: permissionCard({ kind: "app", reason: "So I can find Dana’s last quote." }) + permissionCard({ kind: "location" }) }) }),
  },
  {
    title: "Question card",
    note: "When the agent needs a choice, it asks on a card over the reply box: each choice under its number, a row to write your own, then Skip and Next, faded until there is an answer. The box folds to one line under it.",
    body: appWindow({ body: chatSide({ body: pricing(2) + askedLine(), foot: questionCard({ steps: ["Team size", "Billing", "Competitors", "Review"] }), reply: { folded: true } }) }),
  },
  {
    title: "Question card, several picked",
    note: "A question that takes several answers has a checkbox at each row’s end and counts the picks; picked rows fill their number, and Skip goes once there is an answer.",
    body: appWindow({ body: chatSide({ foot: questionCard({ question: "Which competitors should go in the table?", choices: ["Zendesk", "Intercom", "Freshdesk", "Help Scout"], many: true, pick: [0, 2] }), reply: { folded: true } }) }),
  },
  {
    title: "Questions answered",
    note: "Once answered, the card stays where it was asked with every choice under its number: the picks filled, typed words in a row of their own, and Skipped beside a question left alone.",
    body: appWindow({
      body: chatSide({
        body:
          turnMeta() +
          you("Which plans should we compare?") +
          answeredCard(
            [
              ["Which team size should I compare prices at?", "10 agents", [["10 agents", "Where most of your customers are"], "25 agents", "50 agents"]],
              ["Should I use annual or monthly prices?", "Skipped", ["Annual", "Monthly"]],
              ["Which competitors should go in the table?", ["Zendesk", "Freshdesk", "Gorgias, if it has a team plan"], ["Zendesk", "Intercom", "Freshdesk"]],
            ],
            { note: "Use list prices, not the promo ones on Intercom’s page." },
          ) +
          agent("I’ll compare them at 10 agents."),
      }),
    }),
  },
  {
    title: "Connect card",
    note: "The agent asks to connect an app where it needs it, saying why: one app under its own name, or a row for each with its own Skip and Sign in, the first one’s filled.",
    body: appWindow({
      body: chatSide({
        body:
          turnMeta() +
          you("Put it in Notion and file the follow-ups.") +
          connectAppCard() +
          connectAppCard({ apps: [["Notion", SITES.notion.mark("size-4.5 text-[9px]")], ["Slack", brand("slack", "size-4.5")]], reason: "So I can post the follow-ups with the table." }) +
          connectAppCard({ apps: [["Zendesk", SITES.zendesk.mark("size-4.5 text-[9px]")]], reason: "So I can read your plan’s seat count.", web: true, waiting: true }),
      }),
    }),
  },
  {
    title: "Answered cards as lines",
    note: "A card the person has answered leaves one small line where it stood, or nothing when they turned it down; a permission leaves the same kind of line.",
    body: appWindow({
      body: chatSide({
        body:
          turnMeta() +
          you("Put it in Notion and tell the team what went wrong.") +
          chatNoteLine() +
          chatNoteLine("You didn’t allow Gmail in this chat.", { icon: "prohibit" }) +
          connectedLine() +
          connectedLine({ name: "Slack", mark: brand("slack", "size-4") }) +
          feedbackOffer({ sent: true }) +
          suggestAppCard({ sent: true }) +
          agent("It’s in Notion under Pricing."),
      }),
    }),
  },
  {
    title: "Feedback cards",
    note: "Three cards ask for something for the Instrument team: a problem the agent ran into, an app the directory lacks, and how a chat went.",
    body: appWindow({ body: chatSide({ body: turnMeta() + you("The page kept closing.") + feedbackOffer() + suggestAppCard() + rateChatCard() }) }),
  },
  {
    title: "Message to send",
    note: "A message the agent wrote for the person to send is a box as wide as the column, with Edit, Copy and Send; sent, it says when and opens where it went. A prompt for a new chat is the same box.",
    body: appWindow({
      body: chatSide({
        body:
          turnMeta() +
          you("Draft a note to Dana.") +
          agent("Here’s a note to Dana.") +
          messageToSend() +
          messageToSend({ kind: "prompt", body: "Find what Zendesk, Intercom and Freshdesk charge for each conversation their AI resolves.", sent: "2:39 PM" }),
      }),
    }),
  },
  {
    title: "Memories saved",
    note: "What the agent saved shows under its reply as a narrower box with Undo, each memory’s name over its words.",
    body: appWindow({
      body: chatSide({
        body:
          turnMeta() +
          you("Always quote annual prices, and compare at 10 agents.") +
          agent("I’ll quote annual prices from now on.") +
          changesCard({ title: "Saved 2 memories", rows: [["Quote annual prices", "Saved: “Quote annual prices, not monthly ones.”"], ["Ten agents", "Saved: “You compare help desk plans at 10 agents.”"]] }) +
          changesCard({ undone: true }),
      }),
    }),
  },
  {
    title: "Turns that went wrong",
    note: "A turn that failed ends on a box with the amber warning, what to do about it and the first way on filled; a task that failed wears the same warning, and work that failed wears it on its line.",
    body: appWindow({
      body: chatSide({
        body:
          turnMeta() +
          you("Read the pricing pages again.") +
          activityRow("Opening zendesk.com", { failed: true }) +
          taskCard({ working: false, failed: true, line: "Couldn’t open two of the pages", span: "1m" }) +
          taskCard({ working: false, stopped: true, line: "Stopped", title: "Freshdesk add-ons", span: "12s" }) +
          replyError() +
          replyError({ title: "Instrument paused after working on its own for a while.", line: "", actions: ["Keep going"], report: false }),
        foot: trialEndedNote(),
      }),
    }),
  },
  {
    title: "Finished work opened",
    note: "Opened, a finished turn’s line shows its steps and boxes set in behind a rule, closer together than in the chat. A page and three files went with the message.",
    body: appWindow({
      body: chatSide({
        body:
          turnMeta() +
          sentChips([{ site: "zendesk" }, { files: ["comparison", "prices", "faq"] }]) +
          you("How does our pricing compare?") +
          workedRow("Compared three pricing pages", {
            sites: ["zendesk", "intercom"],
            rows: activityRow("Opened our plans page", { icon: "globe" }) + activityRow("Searched for list prices", { icon: "magnifying-glass", count: "3 searches" }) + taskCard({ working: false, line: "Noted every tier", span: "3m" }) + taskCard({ working: false, line: "Checked the add-ons", title: "Freshdesk add-ons", span: "1m" }),
          }) +
          agent("The comparison is ready.") +
          replyFoot(),
      }),
    }),
  },
  {
    title: "Model picker",
    note: "The picker opens on the connection holding the chosen model. While Auto is all Instrument offers, we draw it centered with its one button.",
    w: PICKER_W,
    h: PICKER_H,
    body: pickerCrop(modelPicker({ open: "instrument", held: "instrument", list: pickerAutoOnly({ on: true }) })),
  },
  {
    title: "Model picker, a connection’s models",
    note: "A connection’s own list opens on what it recommends. The chosen model keeps the button for its effort and speed, and the rail names it under its connection.",
    w: PICKER_W + 300,
    h: PICKER_H,
    body: `<div class="flex h-full items-start gap-0 bg-background"><div class="h-full overflow-hidden rounded-[20px] shadow-float-sm" style="width:${PICKER_W}px">${pickerCrop(
      modelPicker({
        open: "chatgpt",
        held: "chatgpt",
        chosen: "GPT-6 Astra",
        list: pickerRow("GPT-6.1 Sol", { mark: "openai" }) + pickerRow("GPT-6 Astra", { mark: "openai", on: true, levels: true }) + pickerHead("Older versions") + pickerRow("GPT-5.6 Terra", { mark: "openai" }),
      }),
    )}</div><div class="mt-20 ml-3">${modelCard({ name: "GPT-6 Astra", mark: "openai", by: "OpenAI, with your ChatGPT subscription", tiles: [["Context", "400K", "tokens"], ["Released", "Nov 2026"]] })}</div></div>`,
  },
  {
    title: "Model picker, Images",
    note: "Images has a tab beside Chat. With nothing connected that makes them, we offer the trial and Add a provider.",
    w: PICKER_W,
    h: 420,
    body: pickerCrop(pickerNoImages()),
  },
  {
    title: "Model picker, no provider",
    note: "With no AI provider connected, the picker is a narrow panel offering the first.",
    w: PICKER_EMPTY_W,
    h: 250,
    body: pickerCrop(pickerNoProvider()),
  },
  {
    title: "Page wait card",
    note: "When the agent waits on the person in one of the chat’s pages that is out of sight, a card over the composer shows the page, says what to do there, and fills Show page.",
    body: appWindow({ body: chatSide({ foot: pageWaitCard() }) }),
  },
  {
    title: "Page wait card, page in view",
    note: "With the page beside the chat, the card drops its picture and Show page, and Done is filled.",
    body: appWindow({ sides: [[chatSide({ close: true, foot: pageWaitCard({ away: false }) }), { w: 420 }], pageSide({ tabs: [{ site: "zendesk" }], end: "close", chat: false, shield: false })] }),
  },
  {
    title: "Chat in the dark theme",
    note: "The window takes the dark theme from `dark`, which flips every token the kit draws with.",
    body: appWindow({ dark: true, body: chatSide({ working: "Reading plans on zendesk.com" }) }),
  },
  {
    title: "Transcript in the dark theme",
    note: "In the dark theme a chat’s boxes are a pale wash with their top edge lit, over the same rows.",
    body: appWindow({
      dark: true,
      body: chatSide({
        body:
          turnMeta() +
          you("Read the pricing pages and draft a note to Dana.") +
          workedRow() +
          taskCard({ sites: ["zendesk"] }) +
          taskCard({ working: false, line: "Noted every tier on three pricing pages", span: "3m" }) +
          connectAppCard(),
        foot: permissionCard({ more: 1, reason: "So I can read last quarter’s price sheet." }),
      }),
    }),
  },
  {
    title: "Finished reply in the dark theme",
    note: "An answered question, a small line, the reply with its files, and a message waiting its turn, dark.",
    body: appWindow({
      dark: true,
      body: chatSide({
        body:
          turnMeta() +
          you("Which plans should we compare?") +
          answeredCard() +
          connectedLine() +
          agent("I compared them at 10 agents. The table and the prices behind it are in two files.") +
          fileCards(["comparison", "prices"]) +
          replyFoot({ took: "1m 12s" }) +
          you("Add Help Scout too.", { queued: true }),
      }),
    }),
  },
  {
    title: "Cards in the dark theme",
    note: "The message to send, a saved memory, the failed turn and the question card, dark.",
    body: appWindow({
      dark: true,
      body: chatSide({
        stick: "bottom",
        body: messageToSend({ body: "The comparison is ready." }) + changesCard() + replyError(),
        foot: questionCard({ pick: 0 }),
        reply: { folded: true },
      }),
    }),
  },
  {
    title: "Setup welcome",
    note: "Setup fills the app window at a first launch's 1240x840 and opens on what the app is, with Get started.",
    ...SETUP,
    body: setupWelcome(),
  },
  {
    title: "Setup folder",
    note: "Then where the Instrument folder goes, Documents suggested.",
    ...SETUP,
    body: setupFolder(),
  },
  {
    title: "Setup folder in iCloud Drive",
    note: "On a Mac whose Documents iCloud doesn't sync, the folder step offers iCloud Drive beside This Mac, iCloud Drive picked first, with Choose another folder… under them.",
    ...SETUP,
    body: setupFolder({ iCloud: "on" }),
  },
  {
    title: "Setup sign-in",
    note: "Which AI: Google for an Instrument plan with the server's trial, bring your own paid AI subscription, or a key.",
    ...SETUP,
    body: setupChooseAI(),
  },
  {
    title: "Setup subscriptions",
    note: "Use an existing subscription lists ChatGPT, Claude and Grok, each signed in on its own site.",
    ...SETUP,
    body: setupSubscriptions(),
  },
  {
    title: "Setup provider",
    note: "Someone bringing an API key or a local model picks the provider from one searchable list.",
    ...SETUP,
    body: setupProviders(),
  },
  {
    title: "Setup free account",
    note: "After a subscription, a free Instrument account is offered for its extras, with Not now.",
    ...SETUP,
    body: setupFreeAccount(),
  },
  {
    title: "Setup default model",
    note: "The default model from the connection just made, Recommended picked.",
    ...SETUP,
    body: setupModel(),
  },
  {
    title: "Setup apps",
    note: "The person ticks the apps they use, those on their Mac first. Skip stands alone until one is picked, and the picked ones wait to be set up later.",
    ...SETUP,
    body: setupApps({ picked: ["Slack", "Gmail"] }),
  },
  {
    title: "Setup notifications",
    note: "On the Mac, notifications are asked for with an example of one; Continue reads Skip until they are allowed.",
    ...SETUP,
    body: setupNotifications(),
  },
  {
    title: "Setup theme",
    note: "The theme shows at once as it is picked.",
    ...SETUP,
    body: setupTheme(),
  },
  {
    title: "Setup all set",
    note: "The last page finishes setup with Open Instrument.",
    ...SETUP,
    body: setupAllSet(),
  },
  {
    title: "Desktop",
    note: "We show the window at 80% on a Mac, with the menu bar and the Dock around it.",
    ...D,
    body: macDesktop({ windows: placed(appWindow(), { left: 120, top: 70 }) }),
  },
  {
    title: "Notification",
    note: "Instrument's notifications show up as a banner over whatever app is in front.",
    ...D,
    body: macDesktop({
      bar: menuBar({ app: "Finder", menus: ["File", "Edit", "View", "Go", "Window", "Help"] }),
      windows: placed(finderWindow(), { left: 140, top: 110, w: 900, h: 560, scale: 1 }),
      over: macNotification({ sub: PRICING_TITLE, body: "The comparison is ready: at 10 agents our Team plan is 18% under Zendesk Suite Team." }),
    }),
  },
  {
    title: "Finder context menu",
    note: "Right-clicking one of the user's own files opens the Mac's menu, so we draw macOS here rather than Studio.",
    ...D,
    body: macDesktop({
      bar: menuBar({ app: "Finder", menus: ["File", "Edit", "View", "Go", "Window", "Help"] }),
      windows: placed(finderWindow({ pick: 2 }), { left: 140, top: 110, w: 900, h: 560, scale: 1 }),
      over: contextMenu(["Open", ["Open With", { sub: true }], "rule", "Move to Trash", "rule", "Get Info", "Rename", "Quick Look", "rule", ["Share…", { sub: true }], "rule", ["Quick Actions", { sub: true }]], { left: 520, top: 300 }),
    }),
  },
  {
    title: "Website",
    note: "This is the first thing people see before they install, in their own browser.",
    ...D,
    body: macDesktop({
      bar: menuBar({ app: "Safari", menus: ["File", "Edit", "View", "History", "Bookmarks", "Window", "Help"] }),
      windows: placed(
        browserWindow({
          body: `<div class="flex h-full flex-col items-center justify-center gap-5 bg-[#fcfbf8] text-center">${brandMark("size-16")}<div class="font-serif text-[40px] leading-tight font-medium tracking-tight">Instrument</div><div class="space-y-2">${bars2("420px", "360px")}</div><span class="mt-2 flex h-10 items-center gap-2 rounded-full bg-brand-600 px-5 text-[14px] font-medium text-white"><i class="ph ph-apple-logo"></i>Download for Mac</span></div>`,
        }),
        { left: 156, top: 60, w: 1200, h: 780, scale: 1 },
      ),
    }),
  },
];
