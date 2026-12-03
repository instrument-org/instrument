# Plan: put Instrument in winget with the first stable release

Status: open. Waiting on the first stable release from 3.0 on, whose Velopack Setup names Old Habit Software, LLC as the uninstall entry's publisher, as the manifests do. The workflow, manifest templates and fill-in script are on main; the package is not in winget-pkgs yet, so every stable release until it is submits nothing.

People on Windows can then install with `winget install OldHabit.Instrument`, the route Windows users reach for when SmartScreen warns about a new download. How the automation works, and the full steps, are in [releasing.md](../architecture/releasing.md#winget).

## Steps

1. Choose the account that opens the pull requests (a bot account or a person's) and fork microsoft/winget-pkgs with it. Make a classic personal access token with the `public_repo` scope.
2. Publish a stable release from 3.0 on, then run `node apps/studio/scripts/winget-manifests.ts --tag v<version>`.
3. On the Windows test host, `winget validate --manifest <folder>`, then `winget install --manifest <folder>` after `winget settings --enable LocalManifestFiles` from an administrator shell. Nothing has been through either yet; the manifests have only passed the 1.28.0 JSON schemas.
4. Submit with `GITHUB_TOKEN=<token> komac submit <folder>`. The pull request is public, so it waits on a go from the person who owns the release. Accept the Microsoft CLA on it.
5. Once it merges, set the `WINGET_TOKEN` secret, and `WINGET_FORK_OWNER` only when the fork belongs to another account. Setting the secret before the merge makes the next stable publish fail, since Komac only updates a package winget-pkgs already has.
6. On the next stable release, check that `winget.yml` opened its pull request, then mark this plan done.
