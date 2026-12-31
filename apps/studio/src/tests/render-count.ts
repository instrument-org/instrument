/**
 * Counts what React renders, for the tests that hold the window's render work
 * down (`*-renders.browser.test.tsx`): commits, and the components that ran
 * their render, by name. The count is the studio-drive probe's
 * (`.agents/skills/studio-chrome-devtools/scripts/perf-probe-page.js`), so a
 * number here and one from the running app mean the same thing.
 *
 * It stands in for the React DevTools hook, which React reads once, as
 * `react-dom` loads: a test file imports this ahead of everything else, and
 * `renderAppWindow` refuses to count when React did not find it.
 */

/** The part of a React fiber this reads. React does not export the type. */
type Fiber = {
  alternate: Fiber | null;
  child: Fiber | null;
  flags: number;
  sibling: Fiber | null;
  tag: number;
  type: unknown;
};

/**
 * The part of a React root this reads: its tree, and as bits the updates it
 * has yet to commit and those of them that wait on something to load.
 */
type Root = { current: Fiber; pendingLanes: number; suspendedLanes: number };

/** React's PerformedWork flag: the fiber ran its render this commit. */
const PERFORMED_WORK = 1;
/** Function, class, forwardRef, memo and simple memo components. */
const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);

let commits = 0;
let fibers = 0;
let lastCommitAt = 0;
let byComponent = new Map<string, number>();
let lastRoot: Root | undefined;
const roots = new Set<Root>();
const renderers = new Map<number, unknown>();

function nameOf(fiber: Fiber): string {
  const type = fiber.type as
    | null
    | string
    | {
        displayName?: string;
        name?: string;
        render?: { displayName?: string; name?: string };
        type?: { displayName?: string; name?: string };
      };
  if (!type || typeof type === "string") {
    return "?";
  }
  return (
    type.displayName ||
    type.name ||
    type.render?.displayName ||
    type.render?.name ||
    type.type?.displayName ||
    type.type?.name ||
    "anonymous"
  );
}

/** Each component fiber under the root. */
function walk(root: { current: Fiber }, visit: (fiber: Fiber) => void) {
  const stack = [root.current];
  for (let fiber = stack.pop(); fiber; fiber = stack.pop()) {
    if (COMPONENT_TAGS.has(fiber.tag)) {
      visit(fiber);
    }
    if (fiber.child) {
      stack.push(fiber.child);
    }
    if (fiber.sibling) {
      stack.push(fiber.sibling);
    }
  }
}

function countRendered(root: { current: Fiber }) {
  const stack = [root.current];
  for (let fiber = stack.pop(); fiber; fiber = stack.pop()) {
    const before = fiber.alternate;
    const rendered = before === null || (fiber.flags & PERFORMED_WORK) !== 0;
    if (COMPONENT_TAGS.has(fiber.tag) && rendered) {
      fibers++;
      const name = nameOf(fiber);
      byComponent.set(name, (byComponent.get(name) ?? 0) + 1);
    }
    // A subtree React bailed out of keeps last commit's fibers and flags.
    if (fiber.child && (before === null || fiber.child !== before.child)) {
      stack.push(fiber.child);
    }
    if (fiber.sibling) {
      stack.push(fiber.sibling);
    }
  }
}

const host = globalThis as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: unknown };
host.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
  checkDCE() {},
  inject(renderer: unknown) {
    const id = renderers.size + 1;
    renderers.set(id, renderer);
    return id;
  },
  isDisabled: false,
  onCommitFiberRoot(_id: number, root: Root) {
    commits++;
    lastCommitAt = performance.now();
    lastRoot = root;
    roots.add(root);
    countRendered(root);
  },
  onCommitFiberUnmount() {},
  onPostCommitFiberRoot() {},
  onScheduleFiberRoot() {},
  renderers,
  supportsFiber: true,
};

/** Whether React found the hook, which it does only if this loaded first. */
export function isCounting() {
  return renderers.size > 0;
}

/** What rendered over some stretch: commits, and component renders by name. */
export type Renders = {
  byComponent: ReadonlyMap<string, number>;
  commits: number;
  fibers: number;
};

/** How many components the last root committed has mounted. */
export function mountedComponents() {
  let count = 0;
  if (lastRoot) {
    walk(lastRoot, () => {
      count++;
    });
  }
  return count;
}

/** The components that rendered most, for a failure's message. */
export function topComponents(renders: Renders, count = 12) {
  return [...renders.byComponent]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([name, times]) => `${name} ${times}`)
    .join(", ");
}

/** The components that rendered more times in `after` than in `before`, most first, for a failure's message. */
export function grown(before: Renders, after: Renders) {
  return [...after.byComponent]
    .map(
      ([name, times]) =>
        [name, times - (before.byComponent.get(name) ?? 0)] as const,
    )
    .filter(([, more]) => more > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([name, more]) => `${name} +${more}`)
    .join(", ");
}

/**
 * Fails a wait that began at `start` once it is `timeoutMs` old, which only a
 * render loop reaches, naming what rendered since `before`.
 */
function failOnRenderLoop(start: number, before: Renders, timeoutMs: number) {
  if (performance.now() - start > timeoutMs) {
    const during: Renders = { byComponent, commits, fibers };
    throw new Error(
      `React was still committing ${timeoutMs} ms on, a render loop. What rendered while waiting: ${grown(before, during)}.`,
    );
  }
}

/** Whether React has an update to draw that waits on nothing but its turn. */
function isDrawing() {
  return [...roots].some(
    ({ pendingLanes, suspendedLanes }) =>
      (pendingLanes & ~suspendedLanes) !== 0,
  );
}

/** The counts so far, held still. */
function countsNow(): Renders {
  return { byComponent: new Map(byComponent), commits, fibers };
}

/**
 * Waits until the window has drawn what an action set off: two frames in a row
 * with no commit and nothing left for React to draw. React lets frames by
 * while it draws a long chat, so still frames alone don't say it is done. What
 * lands later (a timer, words settling into a draft) is waited for by name,
 * with `expect.poll` or `expect.element`.
 */
export async function settled({
  timeoutMs = 10_000,
}: { timeoutMs?: number } = {}) {
  const start = performance.now();
  const before = countsNow();
  let still = 0;
  let last = lastCommitAt;
  while (still < 2) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    still = lastCommitAt === last && !isDrawing() ? still + 1 : 0;
    last = lastCommitAt;
    failOnRenderLoop(start, before, timeoutMs);
  }
}

/**
 * Waits until nothing has committed for `quietMs`, so a count covers the
 * whole of what an action set off: its commit, the effects that answer it,
 * and any timer shorter than the wait. Real time on every call, so it stays in
 * here, for counting: a test that reads what is on screen waits with `settled`.
 */
async function quiet({
  quietMs = 150,
  timeoutMs = 10_000,
}: { quietMs?: number; timeoutMs?: number } = {}) {
  const start = performance.now();
  const before = countsNow();
  while (performance.now() - Math.max(lastCommitAt, start) < quietMs) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    failOnRenderLoop(start, before, timeoutMs);
  }
}

/** What `action` renders, from a quiet window until it is quiet again. */
export async function rendersOf(action: () => unknown): Promise<Renders> {
  await quiet();
  commits = 0;
  fibers = 0;
  byComponent = new Map();
  await action();
  await quiet();
  // A copy: the live map goes on counting until the next count starts.
  return { byComponent: new Map(byComponent), commits, fibers };
}
