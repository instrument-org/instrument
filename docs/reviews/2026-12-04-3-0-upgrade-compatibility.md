# Instrument 3.0 upgrade compatibility

Reviewed: `f5f7fe356411a1cb30091f3ee0ab6ef1527e23c0..39a5d75891011014c31432500ac2117afa93c2a6` (2,675 commits, 3,814 files, +343,451/−72,605). This targeted expansion starts at shipped `v2.0.11` and follows persisted workspace and machine state into the 3.0 launch path, emphasizing project adoption and mixed-version syncing. One new Important finding under [REVIEW.md](/REVIEW.md).

## Findings

### A. A project edit from 2.0.11 can hide the project on 3.0

- Status: fixed
- Where: [project-records.ts:25](/packages/workspace/src/lib/chat/project-records.ts#L25), [projects.ts:312](/packages/workspace/src/lib/chat/projects.ts#L312), [adopt-project-folders.ts:72](/packages/workspace/src/lib/chat/adopt-project-folders.ts#L72), [tagged 2.0.11 project writer](https://github.com/instrument-org/instrument/blob/f5f7fe356411a1cb30091f3ee0ab6ef1527e23c0/packages/workspace/src/lib/chat/project-records.ts#L63), [tagged 2.0.11 edit path](https://github.com/instrument-org/instrument/blob/f5f7fe356411a1cb30091f3ee0ab6ef1527e23c0/packages/workspace/src/lib/chat/projects.ts#L890)
- What: Upgrade computer A to 3.0. It adds `name` and `home` to the Kitchen project and removes its marker. On computer B, still on 2.0.11 with the marker present, change Kitchen's color before the marker deletion arrives. The edit writes a newer whole record under Kitchen's existing ID without `name` or `home`. The old writer leaves an existing matching marker untouched, so the deletion can still reach B. When the edit reaches A, Projects omits Kitchen and chats with its ID resolve as unfiled. Its files and folder binding remain on disk. A relaunch skips adoption on a machine marked done once there are no markers. This is the same project ID losing fields, separate from the previously recorded two-ID duplicate.
- Evidence: A disposable test ran the actual 3.0 adoption for Kitchen, applied the exact record shape emitted by the tagged 2.0.11 color edit through a second device's synced store, then reran adoption and called `listProjects()`. The record lost its name and home, the second adoption had no work, and the project list was empty while the original machine folder binding remained. Source inspection confirmed that 2.0.11 reconstructs and schema-parses the entire value. The compatibility comment in 3.0 describes a writer added after 2.0.11.
- Fix: Give 3.0 project identity fields storage that the 2.0 writer cannot replace. Preserve the legacy ID and reconcile legacy metadata edits independently. Recover already affected entries from prior adoption records while respecting subsequent edits and retirements. Cover a late edit under the same ID as well as the separately tracked duplicate-ID ordering.
- Note: The [migration decision](/docs/decisions/2026-12-02-projects-are-records-over-any-folder.md#L22) accepts a temporary wrong view on the older computer. The probe shows a missing project on the upgraded computer that survives another adoption attempt.

## Validation and coverage

The Workspace test run passed 24 cases across project adoption and chat-folder migration, including the disposable two-device probe. Studio passed 41 cases across seeded workspace startup, workspace upgrades, settings migration, and machine-data migration. The project implementation implicated above is identical at `v3.0.0-beta.1` and the reviewed head. The earlier [upgrade dialog finding](/docs/reviews/2026-12-04-3-0-launch.md) has a separate fix in `0f6f84951`.

## Not covered

The two-device probe controlled delivery locally and modeled the tagged legacy write. This pass did not run two installed versions with live cloud sync, install an update over a real 2.0 profile, or review every change in the range.
