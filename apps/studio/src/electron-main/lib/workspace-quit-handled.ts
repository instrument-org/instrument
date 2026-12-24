/**
 * Whether a quit goes through the workspace's own quit (its question, Keep
 * running and teardown), which the workspace's start sets up once for the
 * app's run, before the launch's upgrades. Kept apart from that start so
 * the early window's hold reads it without loading the workspace.
 */
let handled = false;

let markHandled: () => void = () => undefined;
const handledOnce = new Promise<void>((resolve) => {
  markHandled = resolve;
});

/** Says a quit now goes through the workspace's own quit, once it is set up. */
export function markWorkspaceQuitHandled(): void {
  handled = true;
  markHandled();
}

/** Whether a quit now goes through the workspace's own quit. */
export function workspaceQuitIsHandled(): boolean {
  return handled;
}

/** Settles once a quit goes through the workspace's own quit (`workspaceQuitIsHandled`). */
export function whenWorkspaceQuitIsHandled(): Promise<void> {
  return handledOnce;
}
