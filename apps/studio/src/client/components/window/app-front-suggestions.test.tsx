import { appMentionToken } from "@/client/lib/app-mention";
import { listedApp } from "@/tests/listed-app";
import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { storedWordsAtom } from "@/client/atoms/prompt-value";
import { AppFront } from "./app-front";
import { WindowContext, type WindowContextValue } from "./context";
import { GroupTabContext } from "./group-tab";
import { ShellContext, type WindowShell } from "./shell-context";

const SUGGESTION = "What did my team send me today?";
const TAB = "tab-page";

vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => undefined, theme: "system" }),
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) => {
        switch (route) {
          case "apps.live.catalog":
          case "apps.live.catalogMarks":
            return [
              {
                authMethods: [],
                category: "communication",
                description: "",
                domain: "mail.google.com",
                examples: [SUGGESTION],
                interfaces: [],
                name: "Gmail",
                signInKind: "web",
                slug: "gmail",
                tagline: "",
                tier: "featured",
              },
            ];
          case "workspace.apps.live.list":
            return {
              apps: [
                listedApp({
                  account: "sam@acme.co",
                  authKind: "none",
                  connection: { status: "connected", updatedAt: 1 },
                  endpoint: "https://mail.google.com",
                  hasCredential: false,
                  home: "https://mail.google.com/mail/",
                  keys: [],
                  name: "Gmail",
                  service: "gmail",
                  signIn: "https://mail.google.com/mail/",
                  slug: "gmail",
                  status: "connected",
                  type: "web",
                }),
              ],
              commandLines: [],
              foldersToChoose: [],
              invalid: [],
              toSetUp: [],
            };
          case "browserExtensions.live.list":
          case "workspace.permissions.cloudFolders":
            return [];
          default:
            return undefined;
        }
      },
    },
  ),
}));

it("puts a suggestion in the page's box once, however often it is pressed", async () => {
  // The window and its shell, as far as the page and its box read them.
  const appWindow = {
    browser: {},
    openScreen: vi.fn(),
  } as unknown as WindowContextValue;
  const shell = {
    projects: [],
    waitingTabIds: new Set<string>(),
  } as unknown as WindowShell;
  const { store } = renderWithProviders(
    <WindowContext value={appWindow}>
      <GroupTabContext
        value={{
          close: vi.fn(),
          group: "g",
          id: TAB,
          showPage: vi.fn(),
          step: vi.fn(),
          versionsOf: undefined,
        }}
      >
        <ShellContext value={shell}>
          <AppFront onToApps={vi.fn()} reportsScreen={false} slug="gmail" />
        </ShellContext>
      </GroupTabContext>
    </WindowContext>,
  );
  const suggestion = await screen.findByRole("button", { name: SUGGESTION });
  for (const _press of [1, 2]) {
    act(() => {
      fireEvent.click(suggestion);
    });
  }

  const words = store.get(
    storedWordsAtom({ id: `app:${TAB}:gmail`, scope: "transient" }),
  );
  expect(words.trimEnd()).toBe(
    `${appMentionToken({ name: "Gmail", slug: "gmail" })} ${SUGGESTION}`,
  );
});
