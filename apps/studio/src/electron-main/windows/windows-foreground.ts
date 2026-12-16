// Which process owns the window Windows has in front, read from user32 in
// this thread through koffi. The two calls take microseconds and start no
// process.
import { createRequire } from "node:module";
import type * as Koffi from "koffi";

type ForegroundCalls = {
  getForegroundWindow: () => unknown;
  getWindowThreadProcessId: (window: unknown, processId: number[]) => number;
};

let calls: ForegroundCalls | undefined;

// A CommonJS package with a native addon, loaded only on Windows.
function foregroundCalls(): ForegroundCalls {
  if (!calls) {
    const koffi = createRequire(import.meta.url)("koffi") as typeof Koffi;
    const user32 = koffi.load("user32.dll");
    const getForegroundWindow = user32.func(
      "void * __stdcall GetForegroundWindow()",
    );
    const getWindowThreadProcessId = user32.func(
      "uint32_t __stdcall GetWindowThreadProcessId(void *hWnd, _Out_ uint32_t *lpdwProcessId)",
    );
    calls = {
      getForegroundWindow: () => getForegroundWindow() as unknown,
      getWindowThreadProcessId: (window, processId) =>
        getWindowThreadProcessId(window, processId) as number,
    };
  }
  return calls;
}

/**
 * The id of the process owning the foreground window, or 0 when no window is
 * in front (a locked screen). Throws when koffi or user32 cannot be loaded.
 */
export function foregroundProcessIdFromUser32(): number {
  const { getForegroundWindow, getWindowThreadProcessId } = foregroundCalls();
  const window = getForegroundWindow();
  if (window === null) {
    return 0;
  }
  const processId = [0];
  getWindowThreadProcessId(window, processId);
  return processId[0] ?? 0;
}
