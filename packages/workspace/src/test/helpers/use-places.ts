import { onTestFinished, TestRunner } from "vitest";

import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../../lib/workspace-config";
import { type WorkspacePlaces } from "../../lib/workspace-places";

/**
 * Gives this process's workspace the places named, and leaves it the rest it
 * has. In a test or its `beforeEach`, what was there before is back once the
 * test ends, unless the test or its `afterEach` has set a config since;
 * outside one (a `beforeAll`, the top of a file), they stay for the file.
 */
export function usePlaces(places: Partial<WorkspacePlaces>): void {
  const before = getWorkspaceConfig();
  const used = { ...before, ...places };
  setWorkspaceConfig(used);
  if (TestRunner.getCurrentTest()) {
    onTestFinished(() => {
      if (getWorkspaceConfig() === used) {
        setWorkspaceConfig(before);
      }
    });
  }
}
