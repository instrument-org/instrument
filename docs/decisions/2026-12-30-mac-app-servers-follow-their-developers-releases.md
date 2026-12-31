# A Mac app's own server follows its developer's releases

**Context.** Some Mac apps' developers ship a server for AI apps as a download of their own, an `.mcpb` bundle, and the directory lists it (`mcp-bundle`, 2Do and BusyCal first). The first design gave each listing one exact version: its address, its checksum, the program inside and the developer's signing team. The app downloaded that version and no other, so each new version reached people only after someone downloaded it, tried it and changed the listing. The directory is served apart from the app, so this never needed an app build, but it was work for every release of every app listed, for as long as it is listed.

**Decision.** A listing says where the developer publishes the server and which installed app it belongs to, and the app gets the developer's newest version itself. For a GitHub release that is the same file of the repository's latest release; for any other address, whatever is there now. The app looks once a day, after a start, and uses a new version from the next start on ([`app-bundle.ts`](../../packages/workspace/src/lib/apps/app-bundle.ts)).

Such a server is effectively a plug-in, and the person already chose to trust its developer by installing the app. So what a version is held to is that developer's signature, not our having seen it: the program has to be signed by the team that signed the installed app, when it is installed and at every start. A version that fails a check is not installed, and the one before it stays in use.

**Rejected.**

- Listing each version by hand, with its checksum: work for every release of every app, and people wait on us for the developer's fixes.
- A scheduled check that tells us a new version is out: the same work, with a reminder.
- Leaving these servers to a skill a chat writes: the agent's commands are sandboxed, and nothing would check who signed the program.

**What this gives up.**

- A release the developer broke reaches people without our having tried it. A version that is signed but does not start, or drops a tool, is used until the developer publishes a better one: the app does not go back to the version before.
- The signature says who made a program, not that it is safe. A developer whose signing key is stolen is a risk here, as it is for the app itself.

**When to look at this again.** If developers' releases break often enough for people to notice, going back to the version before when a new one does not start is the first thing to add. Checking and listing each version ourselves stays possible, for one app or for all of them, if it proves worth the work.
