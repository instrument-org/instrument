import { type AvailabilityServices } from "../../lib/capabilities/define";
import { createMemoryAppsConfig } from "../../lib/apps/memory-config";
import { type WorkspaceServices } from "../../lib/workspace-services";
import { PERSON_ALLOWS, PERSON_NOT_READ } from "./person-allows";

const AREAS = Object.keys({
  apps: true,
  browser: true,
  files: true,
  hosted: true,
  models: true,
  personData: true,
  preferences: true,
  printing: true,
  tabHost: true,
  trash: true,
  workspace: true,
} satisfies Record<
  keyof WorkspaceServices,
  true
>) as (keyof WorkspaceServices)[];

/**
 * The workspace's services with only `given` in them. Reading an area left
 * out throws and names it, so a test gives what the code it runs uses, and
 * hears when that code uses more. `printing: undefined` is a process with
 * no app behind it.
 */
export function createMockServices(
  given: Partial<WorkspaceServices> = {},
): WorkspaceServices {
  // Its getters kept, so a test whose area is replaced between cases can
  // give one that answers the area as it stands.
  const services = Object.defineProperties(
    {},
    Object.getOwnPropertyDescriptors(given),
  );
  for (const area of AREAS) {
    if (!Object.hasOwn(given, area)) {
      Object.defineProperty(services, area, {
        configurable: true,
        get: () => {
          throw new Error(
            `The code under test read \`services.${area}\`, which createMockServices was not given`,
          );
        },
      });
    }
  }
  // Every area is there now, the ones left out as getters that throw.
  return services as WorkspaceServices;
}

/**
 * What a shell asks of this computer as it is made: what its commands need
 * (`Where.available`), with no app behind the workspace to answer, and which
 * apps are connected, which is none.
 */
export const NO_APP: AvailabilityServices & Pick<WorkspaceServices, "apps"> = {
  apps: createMemoryAppsConfig(),
  personData: {},
  preferences: PERSON_NOT_READ,
  printing: undefined,
  tabHost: {},
};

/** Stands for a function of the app's that a test asks after and never calls. */
function neverCalled(): never {
  throw new Error("A test called a function of the app's it only asks after");
}

/** The same services with everything an app can have, where `NO_APP` has none of it. */
export const WHOLE_APP: {
  [Area in keyof AvailabilityServices]-?: Required<
    NonNullable<AvailabilityServices[Area]>
  >;
} = {
  personData: {
    approximateLocation: neverCalled,
    bookmarks: { change: neverCalled, list: neverCalled },
    browserHasSiteData: neverCalled,
    onChatRemoved: neverCalled,
    readBrowserSites: neverCalled,
    readPersonHistory: neverCalled,
  },
  preferences: {
    ...PERSON_ALLOWS,
    acceptLanguage: neverCalled,
    appSettings: { list: neverCalled, set: neverCalled },
    isFeatureOn: () => true,
    programsWithoutSandbox: () => true,
    systemCountry: () => "US",
  },
  printing: { pdfOfPage: neverCalled, printSilently: neverCalled },
  tabHost: {
    guideStepOf: neverCalled,
    isChatInFront: neverCalled,
    pages: { close: neverCalled, open: neverCalled },
    tablessPages: { list: neverCalled },
    tabs: { act: neverCalled, read: neverCalled },
    windowCamera: {
      capture: neverCalled,
      frame: neverCalled,
      pageShows: neverCalled,
    },
  },
};
