import { describe, expect, it, vi } from "vitest";

import { type StackItem, stackOf } from "./file-stack";

// File icons read the viewers' icons through the client, which needs a window.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({}),
}));

const PICTURED = /\.(?:jpg|md|pdf|png)$/;

/** Items by name, a folder's ending in a slash. */
function itemsOf(...names: string[]): StackItem[] {
  return names.map((name) => ({
    hostPath: `/offsite/${name}`,
    kind: name.endsWith("/") ? "folder" : "file",
    kindLabel: name.endsWith("/") ? "Folder" : (name.split(".").at(-1) ?? ""),
    name,
    ...(PICTURED.test(name) ? { previewImageUrl: `thumb:${name}` } : {}),
  }));
}

describe("stackOf", () => {
  it.each([
    {
      expected: ["hilltop.jpg", "agenda.md", "Invoices/"],
      of: "a photo, a page and a folder from a mix",
      picked: [
        "agenda.md",
        "Invoices/",
        "contract.pdf",
        "hilltop.jpg",
        "lakeside.jpg",
      ],
    },
    {
      expected: ["hilltop.jpg", "contract.pdf", "lakeside.jpg"],
      of: "a second photo once each kind has one",
      picked: ["contract.pdf", "hilltop.jpg", "lakeside.jpg", "meadow.jpg"],
    },
    {
      expected: ["a.md", "d.pdf", "b.md"],
      of: "another kind of page before a second of the first",
      picked: ["a.md", "b.md", "c.md", "d.pdf"],
    },
    {
      expected: ["contract.pdf", "Invoices/", "site.zip"],
      of: "a file with a picture before one that is only an icon",
      picked: ["site.zip", "Invoices/", "contract.pdf"],
    },
  ])("takes $of", ({ expected, picked }) => {
    expect(stackOf(itemsOf(...picked)).map(({ name }) => name)).toEqual(
      expected,
    );
  });

  it("puts a photo that is here in front of one kept in the cloud", () => {
    const [cloud, here] = itemsOf("a.jpg", "b.jpg");
    if (!cloud || !here) {
      throw new Error("two photos");
    }
    delete cloud.previewImageUrl;
    expect(stackOf([cloud, here])).toEqual([here, cloud]);
  });
});
