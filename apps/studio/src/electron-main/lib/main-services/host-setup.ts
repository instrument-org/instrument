import {
  loginShellAnswered,
  programSearchPath,
  shellPathReady,
} from "@instrument-org/workspace/programs";
import { installedRouteAnswer } from "@instrument-org/workspace/system-proxy";
import {
  type HostSetupService,
  type StartValues,
} from "@instrument-org/workspace/workspace-host-protocol";

import { findInstalledMacApps } from "../file-open-target";
import { setupStillAsks } from "../setup-state";
import { postToHost } from "../tell-host";

/**
 * Main's side of what the host asks main to set itself up
 * (`process-setup.ts`): the start values `startValues` reads, with the PATH
 * programs run with as main has it and whether setup still asks; each route
 * by main's proxy dispatcher, which reads the system's settings through the
 * default session; and the installed apps the system names.
 */
export function hostSetupService({
  startValues,
}: {
  startValues: () => StartValues;
}): HostSetupService {
  return {
    installedApps: async (bundleIds) => [
      ...(await findInstalledMacApps(bundleIds)),
    ],
    proxyRoute: (origin) => installedRouteAnswer(origin),
    startValues: () => {
      const answered = loginShellAnswered();
      // The login shell runs once per launch, here: a host started before
      // it answers is told its PATH once it does.
      if (!answered) {
        void shellPathReady().then(() => {
          postToHost({
            path: programSearchPath() ?? "",
            type: "programSearchPath",
          });
        });
      }
      return Promise.resolve({
        loginShellAnswered: answered,
        programSearchPath: programSearchPath() ?? "",
        setupAsks: setupStillAsks(),
        values: startValues(),
      });
    },
  };
}
