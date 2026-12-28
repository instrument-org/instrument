import { expect, it } from "vitest";

import { createMemoryAppsConfig } from "../../lib/apps/memory-config";
import { createMockServices } from "./mock-services";

it("answers the areas it was given, and names one it was not as it is read", () => {
  const apps = createMemoryAppsConfig();
  const services = createMockServices({ apps, printing: undefined });

  expect(services.apps).toBe(apps);
  expect(services.printing).toBeUndefined();
  expect(() => services.browser).toThrow("services.browser");
  // Carried on in another object, the areas left out are not read.
  expect({ ...services }).toEqual({ apps, printing: undefined });
});
