# Why Slack's MCP sign-in lapses within a day

**Status:** open · **Check after:** the first lapse of a sign-in made with the Marketplace-approved Slack app · **Last checked:** 2026-12-11

## What we're waiting to learn

Slack's MCP connection has needed a new sign-in within about a day of every sign-in: in one install, four sign-ins in ten days, each lost 19 to 23 hours later. Slack's access tokens last 12 hours, so the first refresh after a sign-in appears to fail every time.

Slack's token endpoint (`https://slack.com/api/oauth.v2.user.access`) refuses with HTTP 200 and `{"ok":false,"error":"..."}`. The MCP SDK cannot read that as an OAuth error, so the refusal reaches the app as a refresh it could not read (`refresh-unanswered` in `mcp/oauth-provider.ts`), and until the refresh log nothing kept Slack's error code. `fetchForMcp` (`packages/workspace/src/lib/apps/mcp/fetch.ts`) now logs every refresh answered without an access token: the token endpoint's host, the status and the error code.

## The signal

In `main.log`, `MCP token refresh refused: slack.com HTTP 200 (<code>)`, or `MCP token refresh failed: slack.com (<message>)` for a request that never got an answer.

## Where to look

The installed app's `<userData>/logs/main.log` and `main.old.log`, and the `logs` a problem report carries.

## What each answer means

| What shows | What it means |
| --- | --- |
| `invalid_refresh_token` | The refresh token was already spent or revoked: look for two refreshes of one token from separate processes (Electron main's launch sign-in check and the workspace server), which `fetchForMcp`'s in-process sharing does not cover |
| A client error (`invalid_client_id`, `bad_client_secret`, `invalid_client`) | The refresh request does not authenticate the client as Slack requires (`client_secret_post`); fix how the client is sent on refresh |
| Any other code | Read Slack's docs for that code before changing anything |
| No refresh line before a lapse | The sign-in is lost some other way; trace what wrote `needs-sign-in` |

`fetchForMcp` hands a 200 with `ok: false` on to the SDK as `invalid_grant` (Slack's codes for its own trouble aside), so the provider reads it as `refresh-refused` and the agent is not told to try again.

## Checked 2026-12-11

Both Macs logged `bad_client_secret`. The sign-ins they refreshed were made with the Slack app deleted on 2026-12-10, so the code says only that its client is gone, nothing about the lapses before. Check again once sign-ins use the approved app.
