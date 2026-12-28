import { onTestFinished, TestRunner } from "vitest";

import {
  installPlaces,
  workspacePlaces,
  type WorkspacePlaces,
} from "../../lib/workspace-places";

/**
 * Gives this process's workspace the places named, and leaves it the rest it
 * has. In a test or its `beforeEach`, what was there before is back once the
 * test and its `afterEach` end; outside one (a `beforeAll`, the top of a
 * file), they stay for the file.
 */
export function usePlaces(places: Partial<WorkspacePlaces>): void {
  useOnlyPlaces({ ...workspacePlaces(), ...places });
}

/** `usePlaces` with every place given: one left out is absent, whatever was there before. */
export function useOnlyPlaces(places: WorkspacePlaces): void {
  const before = workspacePlaces();
  installPlaces(places);
  if (TestRunner.getCurrentTest()) {
    onTestFinished(() => {
      installPlaces(before);
    });
  }
}
