# Plan: the agent can ask for the person's approximate location

Status: done. The app side landed in `216cd03c5`, with evals in `23aceef62`, and the API's `GET /location` is live in production. On a Mac that lets the app have its location, chats use that position first.

The agent knows the computer's time zone and nothing finer, so "plan a weekend somewhere I've never been" gets a random place. The place comes from the Mac's own location where macOS already lets the app have it, and otherwise from an IP lookup through the platform API, which works on every system. Both are behind a permission the person answers in the chat.

## What it does

- `instrument location` in the agent's shell. Allowed, it prints city, region, country, time zone and coordinates: the computer's own with how far off they may be, or an estimate rounded to about 11 km. The output says which. Not allowed, it says so and tells the agent to ask the person where they are. Not answered yet, it looks the place up, puts the permission card above the reply box, and ends the turn; Allow wakes the agent to run it again.
- Nothing is added to every chat's context. The commands line in the computer's system information (`computerCommandsText`) names the command, so the agent runs it when a request depends on where the person is.
- The card is the permission card every folder and app uses: "Can Instrument use your location?", the agent's reason, the place found ("Near Lisbon, Portugal"), whether it is exact or estimated, Allow, Don’t allow, and "Don’t ask again". The place shown is read from the asking computer's lookup, so the card is answered on that computer only, and the place never enters the chat's records before Allow.
- Settings › Permissions gets a Location section with one row on the three levels, Ask first by default. Picking Ask first or Not allowed takes back every yes given in a chat.

## Where things are

- **The Mac's own position** (Studio main, `currentPosition` in `electron-main/lib/mac-native.ts`): read only once macOS allows it ([what that takes](../findings/chromium-never-asks-macos-for-location.md)). A page in the browser raises macOS's prompt, and so does Allow on the card, or Allowed in Settings, where macOS has not asked yet; the agent's command never does. A yes waits up to a minute for the answer, and a no to macOS leaves the chat the estimate. Apple's geocoder names the place, before the card is answered, so the card can show it. Kept in memory for five minutes. With no position, or none it can name, the IP lookup answers.
- **API** (`internal`, `apps/api`): `GET /location` answers from Cloudflare's `cf` data on the request, rounded, never stored, `no-store`, rate limited by IP, a sign-in token optional. 204 when there is nothing.
- **Lookup** (Studio main, `electron-main/platform-api/location.ts`): calls the API, keeps the answer in memory for an hour, and forgets it when the computer wakes from sleep, so a trip shows up. Handed to the workspace as `personLocation` on its config.
- **Permission** (`packages/workspace/src/lib/permissions/location.ts`): kept in the machine folder's `permissions.json` under its own top-level `location` key: the Settings level and each chat's answer, each yes with `exact` where it covers the computer's own position. A yes without it covers an estimate alone, so the card comes back once when the exact position is there to share. An older build parses the file without the key and `json-record-file.ts` carries it forward on every write, so nothing it writes loses it.
- **Ask**: a permission ask with `on: "location"`. `chat-records.md` says a new value never goes in an existing enum outside a data part, because an older build drops the whole line. For an ask that is every line of it, since `on` never changes over an ask's life: an older build on another computer of the workspace does not show the card, exactly as it does not show a `print` ask, which was added as a new ask kind. The answer record (`kind: "permission"`, `allowed` / `always` / `declined`, `never`) uses values every build reads.

## Freshness

One lookup an hour per computer, and one after each wake from sleep. A VPN or a phone hotspot can put the person somewhere else; the agent names the city it found so they can correct it.

## Not built

The wireframe's B (three buttons) and C (asking in setup) rounds. Windows' own location for chats, which would need a call of its own.
