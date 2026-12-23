import http from "node:http";
import { type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fetchPageTitle, isPublicPage } from "./page-title-fetch";

describe("isPublicPage", () => {
  it.each([
    ["https://www.giro.com/product/helmet", true],
    ["http://93.184.215.14/", true],
    ["http://localhost:3000/", false],
    ["http://app.localhost/", false],
    ["http://localhost./", false],
    ["http://router.local./", false],
    ["http://printer.local/", false],
    ["http://intranet/", false],
    ["http://127.0.0.1:8080/", false],
    ["http://192.168.1.1/", false],
    ["http://10.0.0.5/", false],
    ["http://172.20.0.1/", false],
    ["http://[::1]/", false],
    ["https://user:secret@example.com/", false],
    ["ftp://example.com/", false],
  ])("%s is %s", (url, expected) => {
    expect(isPublicPage(url)).toBe(expected);
  });
});

/** Names the test's server stands behind, and one that stands for a private address. */
const ADDRESSES: Record<string, string[]> = {
  "nas.example.com": ["192.168.1.20"],
  "pages.example.com": ["93.184.215.14"],
};

describe("fetchPageTitle", () => {
  let server: http.Server;
  let origin: string;

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      if (request.url === "/page") {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        // The rest of the page never comes; the title is all that is read.
        response.write("<html><head><title>A page</title></head><body>");
        return;
      }
      if (request.url === "/elsewhere") {
        // On to a name for this network, which is never asked.
        response.writeHead(302, { location: "http://nas.example.com/page" });
        response.end();
        return;
      }
      if (request.url === "/data") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end('{"title":"no"}');
        return;
      }
      response.writeHead(404, { "content-type": "text/html" });
      response.end("<title>Not Found</title>");
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port.toString()}`;
  });

  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  const title = (url: string) =>
    fetchPageTitle(url, "test", {
      fetch: (input, init) =>
        fetch(`${origin}${new URL(input as string).pathname}`, init),
      resolve: (host) => Promise.resolve(ADDRESSES[host] ?? []),
    });

  it("reads the title without waiting for the rest of the page", async () => {
    expect(await title("http://pages.example.com/page")).toBe("A page");
  });

  it.each([
    "http://pages.example.com/data",
    "http://pages.example.com/missing",
    "http://pages.example.com/elsewhere",
    "http://nas.example.com/page",
  ])("finds no title at %s", async (url) => {
    expect(await title(url)).toBeUndefined();
  });
});
