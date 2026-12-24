# Plan: an app has ways to connect, and a way is a list of steps

Status: open. Phases 1 and 2 are built, and of 3 and 4 the part a command needs: a `cli` app, its `needs-steps` status, `setUpFromDirectory` taking `token` and `site` as way ids, the steps card on the app's page and the steps row on the chat's card. A service first reached by a sign-in lists its other ways (its key, its site, a chat) under the card on its page, and a sign-in's menu on a chat's card has Other Ways to Connect. An app's own server on this computer (`mcp-app`: a program inside the installed app, or an address the running app serves) is built, with Fantastical, Proxyman and Figma's desktop server as its first entries, then Bear, BusyContacts, DEVONthink, Spark and Day One's; its steps come before connecting, and any app waiting on such steps has the `needs-steps` status and the steps card. A vendor's package that runs here (`mcp-local`) takes steps and arguments from its entry the same way, with Drafts and Airmail as its first entries. A Mac app's scripts in the directory (`app-scripts`) are built, and no entry has any until its scripts are tried against the real app. A sign-in, a key and a server to allow still draw with their own controls, and `mcp-bundle` and `allowFolders` (phase 5) are not built. The agent sets a command up with `app new --command` (phase 6); its eval case is `app-command-on-this-computer`.

The directory reaches each service one way. `catalogWayIn` picks it by an order written in code (extension, hosted server, signed-in API, local server, keyed API, Mac app, site), and every exception since is its own code: `catalogKeyWayIn` with `byKey` for a key beside a sign-in, `onSite` for the site beside a sign-in, `switchWayIn` between exactly those two, `keySteps` as a sentence the key card shows, and four `kind`s of connect control. An app on this computer that needs the person to install something, flip a switch in it, or let a program run has no place in that at all: Obsidian's command line, 2Do's server bundle, 1Password's command line.

This plan makes the two ideas the directory's own: a service has an ordered list of **ways**, and a way is an ordered list of **steps**. What exists today becomes ways of one or two steps written from the fields the directory already has, so no entry changes to keep working and a way with one step draws as the one button it is now.

Related: [`synced-stores.md`](../architecture/synced-stores.md) (the `apps` store), [`agent-sandbox.md`](../architecture/agent-sandbox.md) and [`threat-model.md`](../architecture/threat-model.md) (what runs outside the sandbox, and "What another app does for the agent").

## Words

| Concept | In code | In the app |
|---|---|---|
| One route to a connected app: a sign-in, a token, a command on this computer | `AppWay` | a row under the app's name, "Sign in with GitHub", "Use a token" |
| One thing the person does on that route | `AppStep` | a numbered line in the card |
| What says a step is done | `StepCheck` | the green check beside it |
| What a step's button does | `StepAction` | the button's label |
| Handing the whole setup to a chat | the `agent` way | "Set up with Instrument" |

## The model

```ts
type AppWay = {
  id: string;            // "sign-in", "token", "cli": stable, the agent and a stored choice name it
  label: string;         // "Use a token"
  line: string;          // one sentence under the label
  reach: Interface;      // what the connected app is: today's interface (mcp, openapi, cli, mcp-bundle, web...)
  steps: AppStep[];
};

type AppStep = {
  text: string;
  on?: ("mac" | "windows" | "linux")[];   // left out: every platform
  check?: StepCheck;
  action?: StepAction;
};
```

Checks and actions are closed sets a build implements. An entry composes them and cannot extend them.

| Check | Passes when |
|---|---|
| `{ app: bundleId }` | the app is installed (bundle id on macOS; the platform's own lookup elsewhere) |
| `{ command: name }` | the command is found on the agent shell's `PATH` |
| `{ run: command, has?: text, lacks?: text }` | the entry's own command, run in the agent's sandbox, exits 0 and its output has, or lacks, the text |
| `{ file: path }` | a path under the home folder is there and the app can open it, so a file macOS keeps from the app until the person allows it does not pass |
| `{ connection: status }` | the app's connection has that status (`connected`, or past `needs-key`) |
| `{ answers: address }` | anything answers at the address, which is plain http on this computer |

| Action | Does |
|---|---|
| `{ open: url }` | opens a page, with where it leads shown beside the button (`obsidian.md/download`, Mac App Store) |
| `{ openApp: bundleId }` | brings the app up, with [the steps window](../architecture/steps-window.md) beside it showing the step's `inApp` lines (each a `text`, with `detail` and `keys` where it has them), or its `text` where it has none |
| `{ signIn: true }` | today's sign-in button, with its browser menu |
| `{ key: true }` | today's key field, tested on arrival |
| `{ site: true }` | today's site sign-in and "Done signing in" |
| `{ allowRun: true }` | today's "Allow and connect" for a server that runs here |
| `{ allowFolders: paths }` | adds the folders to this computer's permission rules as Allowed, named in the step; removed with the app |
| `{ confirm: true }` | a Done button, for a step nothing can check |

A step with no check is done when its action has been taken (`open`) or confirmed, which the app's connection on this computer keeps by the step's text (`stepsTaken`), so the go-ahead to run, another window and a later launch do not ask again, and a step the directory rewords is asked again. Where the app’s server then does not start, that step is asked again too, since a setting still off looks the same as one nobody turned on (`runAppTest`). Nothing else about a step is stored: progress is the checks run again, when the card draws and when the window comes back to the front. The connection statuses and the ask records do not change, so an older build reading a newer workspace sees what it always did.

There is no condition, loop or variable. A setup that needs one is a new action or check in code, written for every app, or it goes to the `agent` way.

### Ways from what the directory has

An entry may write `ways` outright. Where it does not, they are read from its `interfaces` in their order, which is already the directory's order of preference:

| Interface | Way | Steps |
|---|---|---|
| `mcp` with a sign-in, `openapi` with `oauth-client` | `sign-in` | `signIn` |
| any with `keyPage` | `token` | `open: keyPage` with `keySteps` as its text, then `key` |
| `mcp` with `auth: none` | `server` | none: tested and connected on the spot |
| a local package (`mcp-local`) | `server` | the interface's `steps`, `key` where it reads one, then `allowRun` |
| `mcp-app` with a `program` | `app` | the interface's `steps`, `key` where it reads one, then `allowRun` |
| `mcp-app` with an `endpoint` | `app` | the interface's `steps` |
| `app-scripts` | `app` | the interface's `steps`, then `allowRun` |
| `mac-app` (Apple's own) | `mac-app` | `allowRun` |
| `extension` | `extension` | as today |
| no interface, or `signIn`/`home` | `site` | `site` |

The `app` way sits where the local package would, before a key and the site, unless its interface says `otherWay`: then it comes after the site, for a server that takes something most accounts lack (Figma's desktop server and its paid seat). An interface's `steps` come before the app connects and its `thenSteps` after, and `wayOfApp` says how many of an app's steps are the first kind.

Every entry ends with the `agent` way. The default is the first way whose platform matches; a way whose first unchecked step fails is still listed, with that step's text as its line and that step's action as its button, and is passed over as the default only when a later way is ready.

### New kinds of reach

- **`cli`**: a command on this computer. The agent runs it in its shell; `instrument app` has no part beyond the guide and the connection. Its guide comes from the entry's `limits`. Covers Obsidian now; `gh`, `stripe` and `op` are the same kind, and of those only `op` can connect on macOS, with `allowFolders`, since the other two keep their sign-in in the Keychain.
- **`mcp-app`**: the server an app on this computer has for itself, in one of two forms. With a `program`, it is a stdio MCP server inside the installed app's bundle, at a path from `Contents`: the manifest is `mcp-local` with `runtime: "app"`, and the program is started, outside the sandbox as the app itself runs, only when the directory lists that program for that app, the app is in the Applications folder, and the program's signature is the listed developer team's at every start (`app-program.ts`), a Developer ID one or Apple's for a Mac App Store copy. With an `endpoint`, it is a server the running app serves at a loopback address, set up as an `mcp` app with no sign-in; an address anywhere else is not read as one. Either form lists `steps` (install the app, turn on its setting), checked with `app`, `file` and `answers`. A build before the format reads past the interface, so an entry reached this way alone names an `app` auth method, which builds before the `cli` way skip the entry for. The two 3.0.4 betas know `app` from the `cli` way and not this format, so they read such an entry without this way. Covers Fantastical and Proxyman (program) and Figma's desktop server (address). An interface marked `otherWay` sits beside the entry's site and does not make the entry an app-only one, which is how Day One keeps its site first.
- **`mcp-local` with steps**: a vendor's package that runs on this machine lists `steps` and `args` as an app's server does, and names the Mac app it drives as `bundleId`, which is the manifest's `macApp` and makes the entry one reached only through that app (no site way). Covers Drafts and Airmail.
- **`app-scripts`**: a Mac app whose only way in is its scripting (AppleScript or Omni Automation), with no server or command line from its vendor. The interface names the app (`bundleId`) and lists `scripts`, each one a tool: a `name`, a `description`, the values it takes (`args`, each a `name`, a `type` of `string`, `number` or `boolean`, and `optional` or not), whether it only reads (`readOnly`), the script as its lines, and its `language` where that is `JavaScript` rather than AppleScript. One definition (`app-scripts.ts`) turns an entry's scripts into tools on the Mac apps' own server, so the manifest is `mcp-local` with `runtime: "bundled"` and the entry's slug as its `package`, and the app is called, held to macOS's answer and refused as Mail and Notes are; no code names an app. A value a chat gives reaches a script only as `argv`, one for each of `args` in their order, a value left out as empty text, and is never written into script text. A script prints one JSON object, which is the tool's answer as it stands, and says what went wrong by raising an error with those words. A script runs outside the sandbox and the directory our API serves is not signed, so scripts are read only from the directory a build ships: a served entry's `app-scripts` interface is replaced whole by the built-in entry's for the same slug, and a served entry that brings scripts for an app the build has none for is not read. A build before the format reads past the interface, so such an entry names an `automation` auth method, which no earlier build reads. Its steps are the interface's `steps` (install the app), then `allowRun`, which is when macOS asks whether Instrument may control the app.
- **A key for a server that runs here**: an `mcp-local` package or an `mcp-app` program that reads a key from its environment says so as `auth: "env:<VAR>"`, the form `app new --auth` takes. The manifest's auth is then `env` with that variable, the way has a `key` step before `allowRun`, and the app waits on the key once its steps are done (`needs-key`), which the key card asks for under the interface's `keyName`. A key the app itself shows is made on no page, so there is no `keyPage`: a step with `openApp` says where in the app to copy it.
- **`mcp-bundle`**: a vendor's server as an `.mcpb` bundle. The entry gives the download address and the developer's signing team; the app downloads it, refuses one not signed by that team, unpacks it into the machine folder's `app-servers/`, and runs it on the person's `allowRun`. The agent never names the program, which keeps "nothing outside the sandbox loads from a place the agent can write". The program's path is this computer's and stays in the machine folder. Covers 2Do.

## What the agent reads

`instrument app catalog <name>` prints the ways and each way's steps as text, with which are done. `connect_app` takes an optional way id, for a person who asked for one. The context message's apps section names an app found on this computer and not connected.

## In the app

- The app's page lists the ways, or the one card when there is one way. A way with one step draws as that step's control and nothing else.
- In a chat, an app waiting on one action has its button in its row. One with more than one step left shows how far along it is and opens the app's page as the other side of the chat's tab group; several apps asked for together are rows of one card.
- The sign-in button's menu gains "Other Ways to Connect", which opens the app's page.

## Phases

1. **Schema and derivation.** `AppWay`, `AppStep`, the checks and actions as Zod schemas in `catalog.ts`; `catalogWays(entry)` with the table above; `catalogWayIn` kept as "the default way's reach" so its callers do not move. `cli` replaces `app-cli`, and Obsidian's entry moves to written steps. Tests: every seed entry derives at least the way it has today.
2. **Checks.** One module that runs a way's checks and answers each step's state, with `run` going through the agent's sandbox. Tests per check, each watched failing.
3. **Setup by way.** `setUpFromDirectory` takes a way id; `byKey`, `onSite` and `switchWayIn`'s two-value argument become that id.
4. **The card.** One steps card drawing the actions with today's controls; the app's page and the chat card both draw it. Split from a chat row.
5. **`mcp-bundle` and `allowFolders`.** Download, signer check, unpack, run; permission rules added and removed with the app.
6. **Agent text and an eval case** for an app on this computer going from not installed to connected.
7. **First entries**: Obsidian, 2Do, GitHub (sign-in and token), Asana's token, 1Password.

Phases 3 and 4 rewrite `way-in.ts`, `set-up.ts`, `connect-controls.tsx`, the chat's connect card and the app's page, so they start from a tree that has GitHub's token way in it.

## Open

- macOS protects another app's group container ("Data shared by 1Password"); the first use of `op` or 2Do's socket from an installed build raises a system prompt, and the step has to say so. Unchecked in a build with its own privacy grants.
- Whether `site` can gain a check (a sign-in cookie seen for the service's domain) so "Done signing in" ticks itself.
- Windows and Linux lookups for the `app` check, and each entry's steps there. Obsidian's command exists on both.
- A build before this one reads a synced `cli` app as one whose setup it cannot read, and lists it broken. An app syncs only once connected, so this needs two computers on different builds sharing a workspace.
- An app connected by its steps that stops answering (its switch turned off, its app quit) is noticed when its page is next opened or its window comes back to the front, and by `app test`; a call made in between fails with the server's own error.
- A program inside an app is checked and then started, so a chat the person opened the Applications folder to could swap it in between.
- Mac App Store and Setapp copies of an app can differ from the developer's own: a different bundle id (Setapp, Spark's App Store copy), or a server left out. An entry names one bundle id, so it reaches one copy; reaching the others takes an interface per copy and choosing the one installed. The App Store copies of Bear and Day One are the ones their entries name, read from installed copies.
- A file in another app's own folder, such as Chrome's profile folder, is kept from the app by macOS. On macOS 27.0 a build with its own privacy grants was asked once to let it access Google Chrome's data, and could open the file after a yes; Chrome's own notes say some versions refuse without asking, where the grant is under Files & Folders in System Settings.
- Things is reached by the server inside it (`thingscli mcp`, Things 3.26), which answers `initialize` and lists its tools without opening Things; the first call that touches to-dos has Things ask the person to allow AI apps on the Mac. Its seven scripts (`app-scripts`), tried against a trial copy of Things 3.25 through `osascript`, stay in the entry after the server for the apps connected through them, whose saved setup names the scripts; no new connection uses them. No tool has been called on the server here. Things Cloud's hosted server (`https://api.culturedcode.com/mcp-beta`) is left out: it cannot read to-dos already there, the vendor supports only ChatGPT, Claude and Grok on it, and connecting it ends sync with devices on Things before 3.26.
- Tyme is listed as a program inside the app that takes a pasted key (`auth: "env:TYME_MCP_TOKEN"`, the token Tyme shows beside Activate MCP Server in its Settings › AI & MCP). Read from Tyme 2026.14: the program, its signer, the switch and the token's variable, and that the server answers "Unauthorized" without the token. With it, a Tyme with no license or trial answers "No License", so its tools have not been listed here. An entry whose server reads a key names an `app_key` auth method, which keeps it from builds that would start the server without the key.
- `script:probe-app-programs` checks every `mcp-app` program entry against an installed copy, here or on a test host, and a vendor's trial copy is enough for it.
- Apps looked at and not yet reachable, with what each waits on:
  - Chrome through `chrome-devtools-mcp --autoConnect` connects and answers from the Chrome that is open, and is held out of the directory: turning on remote debugging and answering macOS's question about Chrome's data is a lot to ask for a listed app, and Chrome listed beside the app's own browser reads as the browser to use with it. A browser extension is the likelier way in.
  - BusyCal: its bridge ships only in a `.mcpb`, signed by the app's team, so it waits on `mcp-bundle`.
  - NotePlan's own server: the app's main program serves it, with an argument the vendor shows only behind Copy MCP Configuration. Its hosted server is listed.
  - Timing's server in the app (`http://127.0.0.1:8463/mcp`): signs a client in with OAuth against the loopback address and its own Allow dialog, untried. Its hosted server is listed.
  - OmniFocus and OmniPlan: Omni Automation only, with no server or command from the vendor, so each is an `app-scripts` entry waiting on its scripts being tried against the real app, since a script nobody has run does not go in the directory. Scripting OmniFocus is part of OmniFocus Pro, and the two-week trial that includes it starts only once an Omni Account is signed in. A copy without Pro refuses a script with -1743, the number macOS's own refusal has, and the words "Scripting OmniFocus is a Pro feature" (read from OmniFocus 4.10.2); a script for it catches that and raises its own error, so the person is told Pro is needed and not that macOS keeps the app out. A script hands its values to Omni Automation as one JSON literal, never spliced into the script's text. A script a chat writes stays refused ([agent-sandbox.md](../architecture/agent-sandbox.md)).
  - TaskPaper needs no way of its own: its documents are plain text, which a chat reads and edits where it reaches them.
  - Actual Budget: its command works against a sync server (address, password and sync id), which the desktop app can run; no single key to ask for.
  - Toggl: its server is for Toggl 2.0, not Toggl Track, and registers no client on the spot.
