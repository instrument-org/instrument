/**
 * A sampling profile of the window's JavaScript, for naming what ran in its
 * slow frames: Chromium's long animation frames name no script on the app's
 * own scheme (`slow-frames.ts`). Runs only while the `frame_profiler` flag is
 * on. The page has to be served with `Document-Policy: js-profiling`
 * (`renderer-host.ts`), or there is no `Profiler` to start.
 */

/**
 * How often the profiler is asked to sample the stack, in ms; 10 is
 * Chromium's least, and Windows rounds it up to 16.
 */
export const SAMPLE_MS = 10;

/** How long one profile runs before it is read and the next begins. */
const PROFILE_MS = 30_000;

/** Samples one profile keeps: three times what `PROFILE_MS` at `SAMPLE_MS` takes. */
const MAX_SAMPLES = 9_000;

/** The parts of a `ProfilerTrace` read here, which TypeScript's DOM types leave out. */
export type ProfileTrace = {
  frames: readonly { name: string }[];
  samples: readonly { stackId?: number; timestamp: number }[];
  stacks: readonly { frameId: number; parentId?: number }[];
};

type Profiler = {
  sampleInterval: number;
  stop: () => Promise<ProfileTrace>;
};
type ProfilerConstructor = new (options: {
  maxBufferSize: number;
  sampleInterval: number;
}) => Profiler;

/** A span of time, as a long animation frame gives it. */
export type Span = { duration: number; startTime: number };

/**
 * Keeps a profile running and hands each one, as it ends, to `read`, with the
 * interval it sampled at. Undefined where the page may not profile. `stop`
 * ends it, reading what it has.
 */
export function startRollingProfile(
  read: (trace: ProfileTrace, intervalMs: number) => void,
): { flush: () => Promise<void>; stop: () => Promise<void> } | undefined {
  const Profiler = (globalThis as { Profiler?: ProfilerConstructor }).Profiler;
  if (Profiler === undefined) {
    return undefined;
  }
  const begin = () => {
    try {
      return new Profiler({
        maxBufferSize: MAX_SAMPLES,
        sampleInterval: SAMPLE_MS,
      });
    } catch {
      // Refused: the page was served without the policy.
      return undefined;
    }
  };
  let current = begin();
  if (current === undefined) {
    return undefined;
  }
  const take = async (next: boolean) => {
    const ending = current;
    current = next ? begin() : undefined;
    if (ending) {
      read(await ending.stop(), ending.sampleInterval);
    }
  };
  const timer = setInterval(() => {
    void take(true);
  }, PROFILE_MS);
  return {
    flush: () => take(true),
    stop: () => {
      clearInterval(timer);
      return take(false);
    },
  };
}

/**
 * The ms each name spent in `spans`, by the samples taken during them. A
 * sample counts under the nearest frame of its stack named as a component
 * (`Transcript`) or a hook (`useCommandMenuRows`) is, since the frame at the
 * top is most often React's own work or a built-in that says nothing of
 * which screen ran it; failing that, under the frame at the top and the one
 * that called it (`getBoundingClientRect < fit`).
 *
 * Each sample stands for the time until the next one, at most twice
 * `intervalMs`, and only the part of that inside a span counts. Chromium
 * spaces samples unevenly, at times dozens in a few ms in a heavy frame, so
 * counting each one as a whole interval overstates some frames several times.
 */
export function timeInSpans(
  trace: ProfileTrace,
  spans: readonly Span[],
  intervalMs: number,
): Map<string, number> {
  const ms = new Map<string, number>();
  const samples = trace.samples.toSorted((a, b) => a.timestamp - b.timestamp);
  const sorted = spans
    .map((span) => ({
      end: span.startTime + span.duration,
      start: span.startTime,
    }))
    .toSorted((a, b) => a.start - b.start);
  let first = 0;
  samples.forEach((sample, index) => {
    const from = sample.timestamp;
    const to = Math.min(
      samples[index + 1]?.timestamp ?? from + intervalMs,
      from + 2 * intervalMs,
    );
    while ((sorted[first]?.end ?? Infinity) <= from) {
      first += 1;
    }
    let inside = 0;
    for (let at = first; (sorted[at]?.start ?? Infinity) < to; at++) {
      const span = sorted[at];
      if (span) {
        inside += Math.min(to, span.end) - Math.max(from, span.start);
      }
    }
    if (inside <= 0 || sample.stackId === undefined) {
      return;
    }
    const name = nameOf(trace, sample.stackId);
    if (name !== undefined) {
      ms.set(name, (ms.get(name) ?? 0) + inside);
    }
  });
  return ms;
}

const COMPONENT_OR_HOOK = /^(?:[A-Z][A-Za-z0-9]*|use[A-Z][A-Za-z0-9]*)$/;

/**
 * Hooks and classes of React and the libraries over it, named as the app's
 * own are, which a sample passes through on its way down from the app's own
 * and which say nothing of which one it was.
 */
const LIBRARY_HOOKS = new Set([
  "EditorView",
  "useActionState",
  "useAtom",
  "useAtomValue",
  "useBaseQuery",
  "useCallback",
  "useContext",
  "useDebugValue",
  "useDeferredValue",
  "useEffect",
  "useEffectEvent",
  "useId",
  "useImperativeHandle",
  "useInfiniteQuery",
  "useInsertionEffect",
  "useLayoutEffect",
  "useMemo",
  "useMutation",
  "useOptimistic",
  "useQueries",
  "useQuery",
  "useQueryClient",
  "useReducer",
  "useRef",
  "useSetAtom",
  "useState",
  "useStore",
  "useSuspenseQuery",
  "useSyncExternalStore",
  "useTransition",
  "QueryObserver",
]);

function nameOf(trace: ProfileTrace, stackId: number) {
  const named: string[] = [];
  for (
    let stack = trace.stacks[stackId];
    stack !== undefined;
    stack =
      stack.parentId === undefined ? undefined : trace.stacks[stack.parentId]
  ) {
    const name = trace.frames[stack.frameId]?.name ?? "";
    if (COMPONENT_OR_HOOK.test(name) && !LIBRARY_HOOKS.has(name)) {
      return name;
    }
    if (name !== "" && named.length < 2 && named[0] !== name) {
      named.push(name);
    }
  }
  return named.length === 0 ? undefined : named.join(" < ");
}
