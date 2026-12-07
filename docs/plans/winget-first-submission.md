# Plan: put Instrument in winget with the first stable release

Status: open. Unblocked: stable releases from 3.0 on name Old Habit Software, LLC as the uninstall entry's publisher, as the manifests do. The v3.0.3 manifests pass `winget validate` and installed through `winget install --manifest` on the Windows test host, over a 2.1 beta, with winget matching the uninstall entry to the package; the first submission (step 4) is next. The workflow, manifest templates and fill-in script are on main; until the package is in winget-pkgs, every stable release submits nothing.

People on Windows can then install with `winget install OldHabit.Instrument`, the route Windows users reach for when SmartScreen warns about a new download. How the automation works, and the full steps, are in [releasing.md](../architecture/releasing.md#winget).

## Steps

1. Choose the account that opens the pull requests (a bot account or a person's) and fork microsoft/winget-pkgs with it. Make a classic personal access token with the `public_repo` scope.
2. Publish a stable release from 3.0 on, then run `node apps/studio/scripts/winget-manifests.ts --tag v<version>`.
3. On the Windows test host, `winget validate --manifest <folder>`, then `winget install --manifest <folder>` after `winget settings --enable LocalManifestFiles` from an administrator shell. SmartScreen stops the Setup until its certificate has a reputation, so the install needs someone at the desktop to choose Run anyway.
4. Submit with `GITHUB_TOKEN=<token> komac submit <folder>`. The pull request is public, so it waits on a go from the person who owns the release. Accept the Microsoft CLA on it with `@microsoft-github-policy-service agree company="Old Habit Software, LLC"`. A new package waits for a volunteer moderator after validation passes: Kangentic's sat 30 days until its author asked two moderators by name, then merged the next day, so ask the same way once a week has gone by.
5. Once it merges, set the `WINGET_TOKEN` secret, and `WINGET_FORK_OWNER` only when the fork belongs to another account. Setting the secret before the merge makes the next stable publish fail, since Komac only updates a package winget-pkgs already has.
6. On the next stable release, check that `winget.yml` opened its pull request, then mark this plan done.
