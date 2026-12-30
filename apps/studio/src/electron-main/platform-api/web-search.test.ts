import { beforeEach, describe, expect, it, vi } from "vitest";

import { getToken } from "./utils";
import { platformSearchRequest } from "./web-search";

vi.mock(import("./headers"), () => ({
  getPlatformApiHeaders: () => HEADERS,
}));
vi.mock(import("@/electron-main/lib/system-country"), () => ({
  systemCountry: () => "US",
}));
vi.mock(import("./base-url"), () => ({
  platformApiBaseUrl: () => "https://api.example.com",
}));
vi.mock(import("./utils"), () => ({
  getToken: vi.fn(),
}));

const HEADERS = {
  authorization: "Bearer test-token",
  "user-agent": "Instrument/1.4.2",
  "x-client-arch": process.arch,
  "x-client-name": "studio",
  "x-client-os-version": "15.6",
  "x-client-platform": process.platform,
  "x-client-version": "1.4.2",
};

const mockGetToken = vi.mocked(getToken);

describe("platformSearchRequest", () => {
  beforeEach(() => {
    mockGetToken.mockReturnValue("test-token");
  });

  it("hands over the search's address, the account's signed headers and the country", async () => {
    expect(await platformSearchRequest()).toEqual({
      headers: HEADERS,
      url: "https://api.example.com/search",
      userLocation: "US",
    });
  });

  it("hands over nothing while no one is signed in to Instrument", async () => {
    mockGetToken.mockReturnValue(undefined);

    expect(await platformSearchRequest()).toBeUndefined();
  });
});
