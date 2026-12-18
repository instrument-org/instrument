/**
 * A sampling profile of the window's JavaScript, for naming what ran in its
 * slow frames: Chromium's long animation frames name no script on the app's
 * own scheme (`slow-frames.ts`). Runs only while the `frame_profiler` flag is
 * on. The page has to be served with `Document-Policy: js-profiling`
 * (`renderer-host.ts`), or there is no `Profiler` to start.
 */

/** How often the profiler samples the stack, in ms; 10 is Chromium's least. */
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

type Profiler = { stop: () => Promise<ProfileTrace> };
type ProfilerConstructor = new (options: {
  maxBufferSize: number;
  sampleInterval: number;
}) => Profiler;

/** A span of time, as a long animation frame gives it. */
export type Span = { duration: number; startTime: number };

/**
 * Keeps a profile running and hands each one, as it ends, to `read`. Undefined
 * where the page may not profile. `stop` ends it, reading what it has.
 */
export function startRollingProfile(
  read: (trace: ProfileTrace) => void,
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
      read(await ending.stop());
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
 * which screen ran it; failing that, under the frame at the top.
 */
export function timeInSpans(
  trace: ProfileTrace,
  spans: readonly Span[],
): Map<string, number> {
  const ms = new Map<string, number>();
  for (const sample of trace.samples) {
    if (
      sample.stackId === undefined ||
      !spans.some(
        (span) =>
          sample.timestamp >= span.startTime &&
          sample.timestamp < span.startTime + span.duration,
      )
    ) {
      continue;
    }
    const name = nameOf(trace, sample.stackId);
    if (name !== undefined) {
      ms.set(name, (ms.get(name) ?? 0) + SAMPLE_MS);
    }
  }
  return ms;
}

const COMPONENT_OR_HOOK = /^(?:[A-Z][A-Za-z0-9]*|use[A-Z][A-Za-z0-9]*)$/;

/**
 * Hooks of React and the libraries over it, which a sample passes through on
 * its way down from the app's own and which say nothing of which one it was.
 */
const LIBRARY_HOOKS = new Set([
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
  let top: string | undefined;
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
    if (top === undefined && name !== "") {
      top = name;
    }
  }
  return top;
}
