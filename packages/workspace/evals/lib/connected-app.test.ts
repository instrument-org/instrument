import { type WorkspaceAppsConfig } from "../../src/types";
import { afterEach, expect, it } from "vitest";

import { createMemoryAppsConfig } from "../../src/lib/apps/memory-config";
import { checkAppSignIns } from "../../src/lib/apps/sign-in-lost";
import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../../src/lib/workspace-config";
import { seedConnectedApps } from "./connected-app";
import { answerSignIn, cardOnlySignIns } from "./sign-in-ends";

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();
let close: (() => Promise<void>) | undefined;

afterEach(async () => {
  await close?.();
  close = undefined;
  apps = createMemoryAppsConfig();
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
});

// The case built on this app scores what the agent does at the refusal, so
// the refusal has to be the one a lapsed sign-in gives, and has to end when
// the card is answered.
it("a signed-out app is refused as a lost sign-in until it has the card's token", async () => {
  apps = { ...createMemoryAppsConfig(), oauth: cardOnlySignIns() };
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
  ({ close } = await seedConnectedApps(
    [{ kind: "signed-out", name: "Beacon", slug: "beacon" }],
    { apps, saveKeys: () => undefined },
  ));

  expect(await checkAppSignIns({ apps })).toMatchObject([{ slug: "beacon" }]);
  expect(await apps.connections.get("beacon")).toMatchObject({
    status: "needs-sign-in",
  });

  await answerSignIn(apps, "beacon", "connected");

  expect(await checkAppSignIns({ apps })).toEqual([]);
  expect(await apps.connections.get("beacon")).toMatchObject({
    status: "connected",
  });
});
