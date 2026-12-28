import { type WorkspaceAppsConfig } from "../../types";
import { wayOfApp } from "./app-way";
import { appChanged, appListChanged } from "./changed";
import { recordStepsTaken } from "./connection";
import { type McpConnectionError } from "./mcp/client";
import {
  isTakenOnTrust,
  type StepState,
  stepStates,
  stepsTakenAmong,
} from "./step-checks";
import { stepProbesHere } from "./step-probes";
import { loadApp } from "./store";
import { runAppTest } from "./test-app";

/**
 * The tests under way that the last step done started, by app. The card
 * beside the other app and the window behind it both look at the steps, and
 * a second look waits on the first one's test.
 */
const testing = new Map<string, Promise<void>>();

/**
 * Where the steps of an app's way stand now, or undefined for an app with
 * none: the ones that come before it connects while it has not, and the
 * ones the person may still take once it has. An app whose steps are all
 * done and that waits on them is tested, which connects it or moves it on
 * to what it needs next, so looking at the steps is what finishes them.
 */
export async function appSteps(
  apps: WorkspaceAppsConfig,
  slug: string,
  signal: AbortSignal,
  /** The steps with no check that the person acted on in the window asking, kept with the app's connection. */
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
  const status = (await apps.connections.get(app.slug))?.status;
  await recordStepsTaken(
    apps,
    app.slug,
    app.manifest,
    [...(taken ?? [])].flatMap((index) => {
      const step = way.steps[index];
      return step !== undefined && step.check === undefined ? [step.text] : [];
    }),
  );
  const look = async () =>
    stepStates(way, {
      ...(await stepProbesHere(way)),
      taken: stepsTakenAmong(
        way,
        (await apps.connections.get(app.slug))?.stepsTaken,
      ),
    });
  let all = await look();
  const before = all.filter((each) => each.index < way.before);
  const isDone = before.every((each) => each.state === "done");
  // The steps that come before connecting decide where the app stands: the
  // last one done moves an app waiting on them on, and one undone again
  // (the app quit, its setting turned off) puts a connected app back.
  if (
    way.before > 0 &&
    (isDone
      ? status === "needs-steps" || status === undefined
      : status === "connected")
  ) {
    const test =
      testing.get(app.slug) ??
      (async () => {
        const { passed } = await runAppTest({
          apps,
          personData: {},
          signal,
          slug,
        });
        // The last step done is the person connecting the app, which a chat
        // waiting on its card hears as it hears a sign-in.
        if (passed) {
          await appChanged(apps, app.slug, { event: "connected" });
        } else {
          appListChanged();
        }
      })().finally(() => testing.delete(app.slug));
    testing.set(app.slug, test);
    await test;
    // A server that did not start asks for a step taken on trust again.
    all = await look();
  }
  // Connected, what is left to show is what the person may still do.
  return (await apps.connections.get(app.slug))?.status === "connected"
    ? all.filter((each) => each.index >= way.before)
    : all.filter((each) => each.index < way.before);
}

/** How long a look at an app's steps after a failed call may take. */
const AFTER_FAILED_CALL_MS = 30_000;

/**
 * Looks at a connected app's steps again after a call to it failed, for the
 * call's failure path to run before it reports the failure. A step undone
 * again (the app quit, its setting turned off) puts the app back on its
 * steps, where its card asks for them, and that step's words are returned.
 * Undefined for an app that stays connected, was not connected, or has no
 * steps; a look that fails changes nothing.
 *
 * A step nothing can check reads as done whatever became of it, so where the
 * server did not start (`connect`) the app is tested, which asks for that
 * step again if it still does not.
 */
export async function stepUndoneAfterFailedCall(
  apps: WorkspaceAppsConfig,
  slug: string,
  signal?: AbortSignal,
  reason?: McpConnectionError["reason"],
): Promise<string | undefined> {
  if ((await apps.connections.get(slug))?.status !== "connected") {
    return undefined;
  }
  const deadline = AbortSignal.timeout(AFTER_FAILED_CALL_MS);
  const lookSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  if (reason === "connect" && (await hasStepTakenOnTrust(slug))) {
    await runAppTest({ apps, personData: {}, signal: lookSignal, slug }).catch(
      () => undefined,
    );
  }
  const states = await appSteps(apps, slug, lookSignal).catch(() => undefined);
  if ((await apps.connections.get(slug))?.status === "connected") {
    return undefined;
  }
  return states?.find((each) => each.state === "next")?.step.text;
}

async function hasStepTakenOnTrust(slug: string): Promise<boolean> {
  const loaded = await loadApp(slug);
  if (loaded.isErr()) {
    return false;
  }
  const { manifest, name, slug: appSlug } = loaded.value;
  const way = wayOfApp(appSlug, manifest, name);
  return way?.steps.slice(0, way.before).some(isTakenOnTrust) ?? false;
}
