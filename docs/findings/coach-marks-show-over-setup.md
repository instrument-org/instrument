# The tab groups introduction shows over setup's notifications step

**Status:** resolved: the window counts a page setup holds on screen as setup being up, and the introduction waits under setup. Seen on 3.0.4, upgrading from 2.0.13 on macOS 26.7. Not caused by the iCloud stall the same computer had ([icloud-backlog-freezes-the-app.md](icloud-backlog-freezes-the-app.md)).

## What happened

On the first launch of 3.0.4 after 2.0.13, setup came back for its notifications step alone, since the bundle ID changed in 3.0 and macOS had not been asked for the new one. While that page was still on screen, the tab groups introduction (`client/components/upgrade-intro/`, the "Instrument got a powerful upgrade" dialog and then its coach marks) drew over it.

The log places it before the stall. That launch took `restoreAppWindows`' setup branch, which logs no `ready-to-show` or `first render` marks, so setup was up from the first paint; its first main-thread report a minute in was quiet (p99 6 ms, max 51 ms), and no hang report covers that process. The macOS hang reports are for two 2.0.13 processes and for the next 3.0.4 launch, six minutes later, which found every setup step answered at boot (`setupStateKnown: 9ms`). The app logs neither setup's steps nor the introduction, so what the person pressed is inferred from the code below and from that later launch.

## Cause

Setup has two ideas of whether it is up, and the window's hold reads the wrong one.

- `SetupHost` draws the step `held?.step ?? state?.step` (`client/components/setup/setup-host.tsx:30`). A step page calls `hold()` to keep itself on screen after the facts settle its step, until the person presses Continue.
- `useIsSetupUp()` reads only main's state, `useSetupState()?.step` (`client/components/setup/use-setup-state.ts:20-21`), and ignores `heldSetupStepAtom`.

The notifications step holds itself before it asks macOS (`client/components/setup/steps/notifications.tsx:103`), since it stays up afterwards to send a test notification and wait for its click. The request route reads the status again (`electron-main/rpc/routes/mac.ts:43`), and once macOS has any answer, allowed or denied, `notificationsAskable` is false (`electron-main/lib/setup-facts.ts:118-119`), so the step is no longer needed (`electron-main/lib/setup-step.ts:55`). For someone back only for that step, main's state goes to `step: null` while the page is still held on screen.

From then until Continue, everything that reads `useIsSetupUp()` treats setup as gone under a setup page that is still drawn:

- `UpgradeIntro` claims the introduction due since the upgrade and shows it (`client/components/upgrade-intro/upgrade-intro.tsx:36`, `:50`). Its dialog and coach mark are Radix portals at the end of the document, so they draw over `SetupHost`'s `z-50` layer.
- `WindowFrame` drops `inert` from the app behind setup and mounts the app-wide modals and both toasters (`client/components/window/window-frame.tsx:90`, `:139`).
- The other readers (`SidebarHiddenHint`, the traffic lights' corner in `inbox-toggle.tsx`, the developer strip) behave as though setup were gone too.

Main has no idea of a held step either: `isSetupUp()` reads false there as well, so the full menu and the window's chords come back (`electron-main/menus/index.ts:96`, `electron-main/menus/app-window.ts:386`) while setup's page is still up.

New installs never see this, since no introduction is due on a first launch. It needs an upgrade from 2.0.x (which makes `tab-groups` due) and setup back for a step that holds itself and then settles by a fact: notifications after the bundle ID change is the common case; choosing AI and the free account hold the same way.

A stall is not needed, but there is a second route that only a slow launch takes: setup's slow facts are waited on for 3 seconds (`SETTLE_DEADLINE_MS`), and a notification status read that lands after that brings setup up later. An introduction already claimed by then stays on screen, since `UpgradeIntro` checks `isSetupUp` only before it claims, never while it is showing. Not observed; read from the code.

## Reproduced

```bash
INSTRUMENT_NOTIFICATION_ANSWER=allowed scripts/studio-drive boot --purpose coach-marks-over-setup --scenario finished-new-step
scripts/studio-drive run --scenario finished-new-step -e '
  await js(`window.__studioDebug.rpc("upgradeIntros.replay", { id: "tab-groups" })`);
  await button("Allow").click();
  await see("Instrument got a powerful upgrade");
  await find("dialog", "Instrument got a powerful upgrade").button("Continue").click();
  return shot();
'
```

`upgradeIntros.replay` makes the introduction due as an upgrade from 2.0.x would. Before Allow, `setup.live.state` is at `notifications` and the introduction is not shown; after it, the state is `step: null`, setup's page is still drawn ("Click the notification Instrument just sent"), the app behind it has no `inert`, the dialog is over setup, and its Continue puts the "Introducing tab groups" coach mark over the page.

## Fix

Make `useIsSetupUp()` count a held step: `(held?.step ?? state?.step ?? null) !== null`, reading `heldSetupStepAtom`. That one change covers every reader in the window (the introduction's claim, `inert`, modals, toasts, the hints). Also have `UpgradeIntro` render nothing while setup is up, keeping its claim, so a setup that comes up after the claim (the late-fact route) hides it until setup is done.

Main's `isSetupUp()` still reads false under a held page, so the menus and chords come back early. Telling main about a hold (a `setup.hold` route that `readSetupState` honors until answer, back or finish) would close that too; it is a larger change, and the window-side fix is the one that stops what was seen.

A test that would catch it: render the window with a held step and main's state at `null`, and assert the introduction does not claim and the frame stays `inert`.
