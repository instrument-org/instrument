import { describe, expect, it } from "vitest";

import { type AppCatalogEntry } from "./catalog";
import { hasAccounts, offersAnotherAccount } from "./way-in";

const site = {
  authMethods: [],
  category: "notes",
  description: "",
  domain: "example.com",
  home: "https://example.com/app",
  interfaces: [],
  name: "Example Notes",
  slug: "example-notes",
  tagline: "",
  tier: "listed",
} satisfies AppCatalogEntry;

describe("hasAccounts and offersAnotherAccount", () => {
  it.each([
    {
      entry: site,
      accounts: true,
      offers: false,
      reached: "on the web, one account a session",
    },
    {
      entry: { ...site, addAccount: "https://example.com/add" },
      accounts: true,
      offers: false,
      reached: "on the web, with no address for each account",
    },
    {
      entry: {
        ...site,
        accountHome: "https://example.com/app?account={account}",
        addAccount: "https://example.com/add",
      },
      accounts: true,
      offers: true,
      reached: "on the web, an address for each account",
    },
    {
      entry: {
        ...site,
        interfaces: [
          {
            endpoint: "https://mcp.example.com/mcp",
            format: "mcp",
            name: "Example MCP server",
          },
        ],
      },
      accounts: true,
      offers: true,
      reached: "by a hosted server's sign-in",
    },
    {
      entry: {
        ...site,
        interfaces: [
          {
            auth: "none",
            endpoint: "https://mcp.example.com/mcp",
            format: "mcp",
            name: "Example MCP server",
          },
        ],
      },
      accounts: false,
      offers: false,
      reached: "by a hosted server that takes no sign-in",
    },
    {
      entry: {
        ...site,
        interfaces: [
          {
            auth: "bearer",
            endpoint: "http://127.0.0.1:12315/mcp",
            format: "mcp-app",
            name: "Example Notes",
          },
        ],
      },
      accounts: false,
      offers: false,
      reached: "through its app on this computer, by a key",
    },
    {
      entry: {
        ...site,
        interfaces: [
          {
            bundleId: "com.example.notes",
            format: "mac-app",
            name: "Example Notes",
          },
        ],
      },
      accounts: false,
      offers: false,
      reached: "through one of the Mac's own apps",
    },
  ] satisfies {
    accounts: boolean;
    entry: AppCatalogEntry;
    offers: boolean;
    reached: string;
  }[])(
    "are $accounts and $offers for a service reached $reached",
    ({ accounts, entry, offers }) => {
      expect(hasAccounts(entry)).toBe(accounts);
      expect(offersAnotherAccount(entry)).toBe(offers);
    },
  );
});
