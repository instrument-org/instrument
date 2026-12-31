# When the `mcp-bundle` entries can drop their version fields

**Status:** open · **Check after:** a beta newer than 3.2.0-beta.3 is out · **Last checked:** never

## What we're waiting to learn

Whether any released build still needs `program`, `sha256` and `teamId` in the 2Do and BusyCal entries (`packages/directory/services/`). The app reads only the address and the app's bundle id ([a Mac app's own server follows its developer's releases](../decisions/2026-12-30-mac-app-servers-follow-their-developers-releases.md)). 3.2.0-beta.3 requires the other three, and drops an entry without them.

## The signal

- **The newest beta is after 3.2.0-beta.3 and has the change:** no build we check against needs the fields.
- **3.2.0-beta.3 is still the newest beta:** leave them.

## Where to look

- `git tag --list 'v*' --sort=-creatordate | head`.
- `node scripts/check-directory-against-releases.ts`, with the fields deleted, reads the directory with the newest stable release and the newest beta.

## What each answer means

- **No build needs them:** delete `program`, `sha256` and `teamId` from both `service.json` files. A version listed there goes out of date, and nothing should invite someone to keep it up.
- **One still does:** check again after the next beta. Until then their stale version is harmless: 3.2.0-beta.3 installs that one, and later builds ignore it.

## Result
