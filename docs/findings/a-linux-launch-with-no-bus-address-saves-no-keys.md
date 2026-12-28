# A Linux launch with no session bus address saves no keys

**Status:** open, low impact, seen 2026-12-28 on GitHub's Ubuntu runner with Electron 46; not seen on a desktop, whose login sets the address.

Started with no `DBUS_SESSION_BUS_ADDRESS`, the app fills it in from the user's runtime folder (`setupDBusAddress` in [`setup-dbus-env.ts`](../../apps/studio/src/electron-main/lib/setup-dbus-env.ts)) and finds the Secret Service on that bus. It then still logs `Keyring: gnome_libsecret, encryption unavailable, so keys and sign-ins are not saved`, and adding a provider says the computer's keyring isn't available.

## What two runs showed

Both ran the packaged app in the Smoke Test workflow, with gnome-keyring running and unlocked on the user's session bus.

| At launch | The app's own check | Chromium's log | Encryption |
| --- | --- | --- | --- |
| No address | `the Secret Service is there` | `Failed to connect to the bus: … Unknown address type`, throughout | unavailable |
| The address set | `the Secret Service is there` | no bus errors | available |

So the address the app sets reaches `dbus-send`, which it runs, and not Chromium in its own process, which reaches the keyring itself. The likely reason, not read in the source: Chromium takes the address as the process starts, before any of the app's JavaScript.

## Who it reaches

A launch from outside a desktop session: over SSH, from cron or a systemd unit with no user environment, or in CI. The smoke test's workflows set the address before they start the app.

## What might resolve it

Where `setupDBusAddress` had to fill the address in, starting the app again with it in the environment, once, before anything is open. Check first that a desktop someone uses ever starts the app this way: the `Set DBUS_SESSION_BUS_ADDRESS=` line in a problem report's log says so.
