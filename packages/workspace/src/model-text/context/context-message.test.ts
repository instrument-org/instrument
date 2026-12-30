import { describe, expect, it } from "vitest";

import { getUserText } from "./context-message";

describe("getUserText", () => {
  it("names the signed-in user, by email alone when the account has no name, and nobody while signed out or where there is no account to read", async () => {
    await expect(
      getUserText({
        getUser: () =>
          Promise.resolve({ email: "ada@example.com", name: "Ada Lovelace" }),
      }),
    ).resolves.toBe(
      "The user's name is Ada Lovelace, signed in as ada@example.com.",
    );
    await expect(
      getUserText({
        getUser: () => Promise.resolve({ email: "ada@example.com" }),
      }),
    ).resolves.toBe("The user is signed in as ada@example.com.");
    await expect(
      getUserText({ getUser: () => Promise.resolve(undefined) }),
    ).resolves.toBeUndefined();
    await expect(getUserText({})).resolves.toBeUndefined();
  });
});
