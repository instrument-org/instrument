import { wayOfApp } from "./app-way";
import { appChanged } from "./changed";
import { readConnection } from "./connection";
import { type StepState, stepStates } from "./step-checks";
import { stepProbesHere } from "./step-probes";
import { loadApp } from "./store";
import { runAppTest } from "./test-app";

/**
 * Where the steps of an app's way stand now, or undefined for an app with
 * none: the ones that come before it connects while it has not, and the
 * ones the person may still take once it has. An app whose steps are all
 * done and that waits on them is tested, which connects it or moves it on
 * to what it needs next, so looking at the steps is what finishes them.
 */
export async function appSteps(
  slug: string,
  signal: AbortSignal,
  /** The steps with no check that the person acted on in the window asking. */
  taken?: ReadonlySet<number>,
): Promise<StepState[] | undefined> {
  const loaded = await loadApp(slug);
  if (loaded.isErr()) {
    return undefined;
  }
  const app = loaded.value;
  const way = wayOfApp(app.slug, app.manifest, app.name);
  if (way === undefined) {
    return undefined;
  }
  const all = await stepStates(way, await stepProbesHere(way, { taken }));
  const before = all.filter((each) => each.index < way.before);
  const isDone = before.every((each) => each.state === "done");
  const status = (await readConnection(app.slug))?.status;
  // The steps that come before connecting decide where the app stands: the
  // last one done moves an app waiting on them on, and one undone again
  // (the app quit, its setting turned off) puts a connected app back.
  if (
    way.before > 0 &&
    (isDone
      ? status === "needs-steps" || status === undefined
      : status === "connected")
  ) {
    const { passed } = await runAppTest({
      signal,
      slug,
      ...(taken && { taken }),
    });
    // The last step done is the person connecting the app, which a chat
    // waiting on its card hears as it hears a sign-in.
    await appChanged(app.slug, passed ? { event: "connected" } : undefined);
  }
  // Connected, what is left to show is what the person may still do.
  return (await readConnection(app.slug))?.status === "connected"
    ? all.filter((each) => each.index >= way.before)
    : before;
}
