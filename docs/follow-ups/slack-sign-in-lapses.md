# Why Slack's MCP sign-in lapses within a day

**Status:** resolved 2026-12-27: Slack granted a refresh through our API · **Last checked:** 2026-12-27

## What we're waiting to learn

Slack's MCP connection has needed a new sign-in within about a day of every sign-in: in one install, four sign-ins in ten days, each lost 19 to 23 hours later. Slack's access tokens last 12 hours, so the first refresh after a sign-in appears to fail every time.

Slack's token endpoint (`https://slack.com/api/oauth.v2.user.access`) refuses with HTTP 200 and `{"ok":false,"error":"..."}`. The MCP SDK cannot read that as an OAuth error, so the refusal reaches the app as a refresh it could not read (`refresh-unanswered` in `mcp/oauth-provider.ts`), and until the refresh log nothing kept Slack's error code. `fetchForMcp` (`packages/workspace/src/lib/apps/mcp/fetch.ts`) now logs every refresh answered without an access token: the token endpoint's host, the status and the error code.

Slack's tokens are redeemed and refreshed through our API, which adds the client's secret (`"tokenExchange": "api"` on Slack's directory entry). What is left to see is one real refresh, more than 12 hours after a sign-in, that Slack answers with new tokens.

## The signal

The fix works when our API counts a Slack refresh Slack granted: `api.oauth_token.exchanged` with `app: "slack"`, `grant: "refresh_token"`, `outcome: "tokens"`. A refusal has `outcome: "refused"` and Slack's code in `error`. On the computer, Slack goes on answering more than 12 hours after its sign-in with no new sign-in. A grant logs nothing there, so a quiet log alone proves nothing.

A refusal is also in `main.log`, naming our API's host, which GitHub and the other clients whose secret our API holds share: `MCP token refresh refused: <our API's host> HTTP 200 (<code>)`. A refresh that names `slack.com` did not go through our API, so the app had not read the directory that sends it there: `MCP token refresh refused: slack.com HTTP 200 (<code>)`, or `MCP token refresh failed: slack.com (<message>)` for a request that never got an answer.

## Where to look

The API's `api.oauth_token.exchanged` events in its analytics, from 2026-12-26 on, and the Slack entry's `status` in `<userData>/machine/<local id>/keys/app-connections.json` on the computer that signed in. Then the installed app's `<userData>/logs/main.log` and `main.old.log`, and the `logs` a problem report carries.

## What each answer means

| What shows | What it means |
| --- | --- |
| `invalid_refresh_token` | The refresh token was already spent, revoked, or left unused for 30 days, as long as Slack keeps one for an app with PKCE on. For one that was none of those, look for two refreshes of one token from separate processes (Electron main's launch sign-in check and the workspace server), which `fetchForMcp`'s in-process sharing does not cover |
| A client error (`invalid_client_id`, `bad_client_secret`, `invalid_client`) | Slack knew the refresh token and refused the client. From our API, the secret it holds is wrong; from `slack.com`, the app sent none |
| Any other code | Read Slack's docs for that code before changing anything |
| No refresh event, and Slack still connected | No renewal has come due: the app renews only when it next uses Slack. Use Slack in a chat there, then look again |
| No refresh line before a lapse | The sign-in is lost some other way; trace what wrote `needs-sign-in` |

`fetchForMcp` hands a 200 with `ok: false` on to the SDK as `invalid_grant` (Slack's codes for its own trouble aside), so the provider reads it as `refresh-refused` and the agent is not told to try again.

## Checked 2026-12-11

Both Macs logged `bad_client_secret`. The sign-ins they refreshed were made with the Slack app deleted on 2026-12-10, so the code says only that its client is gone, nothing about the lapses before. Check again once sign-ins use the approved app.

## Checked 2026-12-24

A sign-in made with a later client on 2026-12-21 lapsed the same way: `bad_client_secret` on its first refresh, 14 hours later, and the app signed out of Slack two seconds after. So the refresh does not authenticate the client. The directory the API serves gives Slack a `clientId` and no `tokenExchange`, so the refresh goes straight to Slack with no secret. Slack's [PKCE page](https://docs.slack.dev/authentication/using-pkce/) lets only a token from a desktop redirect (a custom scheme, or `localhost` for an app that opted into PKCE) refresh without one, and this sign-in returns through the API's `https` relay, a server redirect.

## Checked 2026-12-25

Slack's token endpoint judges the refresh token before the client: a made-up refresh token gets `invalid_refresh_token` with no secret and with a wrong one alike, and a made-up code gets `invalid_code` the same way. So the `bad_client_secret` above means Slack knew the refresh token and wanted only the secret, and a made-up token can't show that a secret is right. `oauth.v2.exchange` judges the secret first: with a made-up `token`, `bad_client_secret` means the secret is wrong, and any other code that it passed.

## Checked 2026-12-26

The first real sign-in was redeemed through our API that morning, so its first renewal comes due that night, the next time the app uses Slack after 12 hours.

One refresh past 12 hours that Slack grants closes this file.

## Result

On December 27 at 17:26 UTC, the production API recorded one Slack `refresh_token` exchange with `outcome: tokens`, more than 12 hours after the sign-in recorded above. A Slack read also succeeded on macOS. The event does not identify the computer or link the renewal to a particular sign-in.

Slack refused two earlier attempts on December 26 with `invalid_refresh_token`, not `bad_client_secret`. Neither refusal recurred on December 27 by the time of the check. The grant confirms that routing refreshes through the API (`b6363d53b4`) lets Slack authenticate the client and issue new tokens. It does not explain the two earlier refusals.
