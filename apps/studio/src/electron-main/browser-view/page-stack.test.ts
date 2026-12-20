import type { OnHeadersReceivedListenerDetails } from "electron";

import { describe, expect, it } from "vitest";

import { describeStack, withCallStacksOn } from "./page-stack";

describe("describeStack", () => {
  it("names each frame on one line, without a query, fragment or data URL's content", () => {
    expect(
      describeStack(
        [
          "    at spin (https://shop.example/app.js?token=secret#top:42:10)",
          "    at data:text/javascript,while(true){}:1:1",
          "    at HTMLButtonElement.onclick (https://shop.example/cart?id=7:3:33)",
        ].join("\n"),
      ),
    ).toMatchInlineSnapshot(
      `"spin (https://shop.example/app.js:42:10) < data::1:1 < HTMLButtonElement.onclick (https://shop.example/cart:3:33)"`,
    );
  });

  it("names the innermost 15 frames and counts the rest", () => {
    const stack = Array.from(
      { length: 17 },
      (_, index) => `    at f${index} (https://shop.example/a.js:1:1)`,
    ).join("\n");
    expect(describeStack(stack)).toMatch(/f14 \(.*\) < 2 more$/);
  });
});

function headersOf(
  resourceType: OnHeadersReceivedListenerDetails["resourceType"],
  responseHeaders: Record<string, string[]>,
) {
  // The listener reads only these two of the details Electron passes.
  return { resourceType, responseHeaders } as OnHeadersReceivedListenerDetails;
}

describe("withCallStacksOn", () => {
  it("follows the site's own Document-Policy, under the site's spelling", () => {
    expect(
      withCallStacksOn(
        headersOf("mainFrame", { "Document-Policy": ["force-load-at-top=?0"] }),
        {},
      ).responseHeaders,
    ).toMatchInlineSnapshot(`
      {
        "Document-Policy": [
          "force-load-at-top=?0",
          "include-js-call-stacks-in-crash-reports",
        ],
      }
    `);
  });

  it("leaves what is not a tab's document alone", () => {
    expect(withCallStacksOn(headersOf("script", {}), {})).toEqual({});
  });
});
