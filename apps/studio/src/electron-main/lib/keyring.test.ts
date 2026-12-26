import { afterEach, expect, it, vi } from "vitest";

const encrypt = vi.hoisted(() => vi.fn<(text: string) => Promise<Buffer>>());
vi.mock("electron", () => ({ safeStorage: { encryptStringAsync: encrypt } }));

const { hasKeyring } = await import("./keyring");

const platform = Object.getOwnPropertyDescriptor(process, "platform");
afterEach(() => {
  if (platform) {
    Object.defineProperty(process, "platform", platform);
  }
});

// Chromium marks a Mac's keychain key `v10` too, where it is the person's own.
it.each([
  { found: true, on: "darwin", tag: "v10" },
  { found: true, on: "linux", tag: "v11" },
  { found: false, on: "linux", tag: "v10" },
])("on $on, a text marked $tag means a keyring: $found", async (each) => {
  Object.defineProperty(process, "platform", { value: each.on });
  encrypt.mockResolvedValue(Buffer.from(`${each.tag}text`));
  expect(await hasKeyring()).toBe(each.found);
});

it("finds none where nothing can be encrypted, as after a Deny on a Mac", async () => {
  encrypt.mockRejectedValue(new Error("Error while encrypting the text"));
  expect(await hasKeyring()).toBe(false);
});
