// How many of Node's file threads each of the app's processes has. Each
// process has a pool of its own, which libuv starts at the first file call
// and sizes from `UV_THREADPOOL_SIZE` as it does. Main's is set here, before
// any other module runs; each process main starts is handed its own size in
// its environment (`threadPoolEnv`), since it would otherwise inherit main's.
//
// A listing in a folder macOS guards holds its thread for as long as the
// system's prompt about that folder is up, and macOS asks about one folder
// at a time while the rest wait in line: with Node's four, a few such waits
// stall every file read in that process until the person answers.
//
// Together they stay well under 64. A read in a cloud-synced folder can need
// macOS's approval to reach the folder's provider (iCloud Drive's among
// them), and sandboxd takes each approval, from every process on the
// computer, on a thread of its own that waits for the answer on another; at
// 64 requests in flight its threads run out, the answers never come, and
// every approval on the computer waits until sandboxd is restarted
// (docs/findings/sandboxd-deadlocks-at-64-approvals.md).

/**
 * Approvals in flight at which sandboxd stops answering any.
 *
 * @testonly
 */
export const SANDBOXD_APPROVAL_LIMIT = 64;

/**
 * Each process's pool. The host does the agent's file work and reads every
 * chat's workspace files; main does the windows' and Files'; the shell runs
 * every chat's commands; the copier reads and writes only records, and on
 * macOS its read of a file iCloud evicted fails at once rather than holding
 * a thread (`lib/records-copier.ts`).
 */
export const THREAD_POOL_SIZES = {
  copier: 4,
  host: 16,
  main: 8,
  shell: 8,
} as const satisfies Record<string, number>;

/** The environment for a process main starts, with that process's pool size. */
export function threadPoolEnv(
  child: Exclude<keyof typeof THREAD_POOL_SIZES, "main">,
): NodeJS.ProcessEnv {
  return {
    ...process.env,
    UV_THREADPOOL_SIZE: String(THREAD_POOL_SIZES[child]),
  };
}

process.env.UV_THREADPOOL_SIZE ??= String(THREAD_POOL_SIZES.main);
