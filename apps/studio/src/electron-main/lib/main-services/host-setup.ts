import {
  type HostSetupService,
  notServedYet,
} from "@instrument-org/workspace/electron";

/** Main's side of what the host asks main to set itself up (H2-process-setup). */
export function hostSetupService(): HostSetupService {
  return {
    installedApps: notServedYet("hostSetup.installedApps"),
    proxyRoute: notServedYet("hostSetup.proxyRoute"),
    startValues: notServedYet("hostSetup.startValues"),
  };
}
