# Whether staying on Radix still holds

**Status:** open · **Check after:** 2027-01-28 · **Last checked:** 2026-11-30

## What we're waiting to learn

[The app stays on Radix](../decisions/2026-11-30-the-app-stays-on-radix.md) because moving to Base UI would buy nothing a person can see. That rests on Radix still being kept up, in its own slow way, and on nothing here needing what only Base UI has. This is the check that either has changed.

## The signal

- **Radix's main branch.** Its longest gap between commits since January 2025 was 106 days. A gap that began 2026-10-14 passes that on 2027-01-28. Also: any statement from Radix or WorkOS about its status.
- **Radix releases.** Whether the fixes that were only release candidates on 2026-10-14 (outside click deferred, pointer transfer to a flipped submenu, IME keydowns, the `aria-hidden` fork, content unclickable for its first frame) have shipped.
- **Base UI releases.** A release after 1.9.0, which carries its popup rewrite. Its bug with popups under CSS zoom (mui/base-ui#6252) does not reach the app, whose windows are scaled with Electron's page zoom.
- **Here.** A Radix bug worked around in a wrapper since the last check, or a surface that wanted a combobox, a filterable select or another component Radix lacks.

## Where to look

- `gh api 'repos/radix-ui/primitives/commits?per_page=1'` for the newest commit, and `npm view @radix-ui/react-dialog dist-tags` for what is released against what is only a candidate.
- `npm view @base-ui/react time` for releases.
- `git log --since=<last checked> -i --grep=radix -- apps/studio/src/client/components/ui` for workarounds added here.

## What each answer means

- **Radix has merged and released:** take the releases the way the plan's phase 0 did, with the overlay probe described in the plan, and move the date.
- **Radix has passed its longest gap with no word:** it is no longer slow, it is stopped. Reopen the decision; the spike's result says Base UI works here, and Ark UI is the alternative worth a spike.
- **Base UI has released its rewrite:** nothing to do unless the decision is reopened. If it is, rerun the spike's probe on that release first.
- **A component only Base UI has is wanted here:** build that surface on Base UI alone, with `positionMethod="fixed"` on each Positioner and the popup marked for the window's overlay rules, as the plan's phase 1 records.
- **None of these:** move the date.
