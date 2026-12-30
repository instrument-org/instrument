import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ api: "" }));

vi.mock("@/electron-main/platform-api/base-url", () => ({
  platformApiBaseUrl: () => mocks.api,
}));

import { signInRelay } from "./sign-in-relay";

it.each([
  ["https://api.instrument.work", "https://api.instrument.work"],
  [
    "https://staging.api.instrument.work",
    "https://staging.api.instrument.work",
  ],
  ["https://api.tryinstrument.com", "https://api.instrument.work"],
  ["http://localhost:49100", "https://staging.api.instrument.work"],
])("relays a sign-in for %s through %s", (api, relay) => {
  mocks.api = api;
  expect(signInRelay()).toBe(relay);
});
