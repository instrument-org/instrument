import { wayOfApp } from "./app-way";
import { readConnection } from "./connection";
import { type StepState, stepStates } from "./step-checks";
import { stepProbesHere } from "./step-probes";
import { loadApp } from "./store";
import { runAppTest } from "./test-app";

/**
 * Where each step of an app's way stands now, or undefined for an app with
 * no steps. An app whose steps are all done and that is not yet connected
 * is tested, which connects it, so looking at the steps is what finishes
 * them.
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
  const states = await stepStates(way, await stepProbesHere(way, { taken }));
  const isDone = states.every((each) => each.state === "done");
  const status = (await readConnection(app.slug))?.status;
  if (isDone !== (status === "connected") && status !== "declined") {
    await runAppTest({ signal, slug, ...(taken && { taken }) });
  }
  return states;
}
