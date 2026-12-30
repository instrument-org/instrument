import { createMemoryAppsConfig } from "../../src/lib/apps/memory-config";
import {
  servicesOf,
  type WorkspaceServices,
} from "../../src/lib/workspace-services";
import { unavailableWebSearchClient } from "../../src/schemas/web-search";
import { createMockServices } from "../../src/test/helpers/mock-services";
import { NO_MODELS } from "../../src/test/helpers/no-models";
import { PERSON_ALLOWS } from "../../src/test/helpers/person-allows";
import { createStubBrowserConfig } from "../../src/test/helpers/stub-browser-config";

/** The services of a script with no app, model or page behind it, and no workspace started. */
export function createStubServices(): WorkspaceServices {
  return createMockServices(
    servicesOf({
      apps: createMemoryAppsConfig(),
      browser: createStubBrowserConfig(),
      hosted: { webSearch: unavailableWebSearchClient },
      models: NO_MODELS,
      preferences: PERSON_ALLOWS,
      printing: undefined,
      trash: {
        move: () => Promise.reject(new Error("Not implemented")),
        putBack: () => Promise.reject(new Error("Not implemented")),
      },
    }),
  );
}
