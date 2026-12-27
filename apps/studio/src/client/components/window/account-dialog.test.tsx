import { ShellContext } from "@/client/components/window/shell-context";
import { listedApp } from "@/tests/listed-app";
import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen } from "@testing-library/react";
import { type ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AccountDialog } from "./account-dialog";

const mocks = vi.hoisted(() => ({ mutated: vi.fn(), startChat: vi.fn() }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        mocks.mutated(route, input);
        return null;
      },
      query: () => undefined,
    },
  ),
}));

type App = ComponentProps<typeof AccountDialog>["app"];

const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 0)));

function show(app: object = {}) {
  const onOpenChange = vi.fn();
  renderWithProviders(
    // Only what the dialog reads of the shell is here.
    <ShellContext value={{ startChatWith: mocks.startChat } as never}>
      <AccountDialog
        app={
          listedApp({
            account: "sam@harbordesk.example",
            name: "Slack",
            service: "slack",
            slug: "slack",
            ...app,
          }) as unknown as App
        }
        onOpenChange={onOpenChange}
        open
        serviceIcon={undefined}
        serviceSite={undefined}
      />
    </ShellContext>,
  );
  return onOpenChange;
}

const nameField = () => screen.getByRole("textbox", { name: "Account name" });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Edit account", () => {
  it("sends the name alone when only it changed", async () => {
    const onOpenChange = show();
    fireEvent.change(nameField(), { target: { value: " Harbor Desk " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await settle();

    expect(mocks.mutated.mock.calls).toEqual([
      ["workspace.apps.setLook", { name: "Harbor Desk", slug: "slack" }],
    ]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends nothing when nothing changed", async () => {
    const onOpenChange = show();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await settle();

    expect(mocks.mutated).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("clears the person's name for it when the account's own is typed back", async () => {
    show({ look: { color: "#007fc3", isChosen: false, name: "Work" } });
    fireEvent.change(nameField(), {
      target: { value: "sam@harbordesk.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await settle();

    expect(mocks.mutated.mock.calls).toEqual([
      ["workspace.apps.setLook", { name: "", slug: "slack" }],
    ]);
  });

  it("takes the mark off with None, once saved", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Choose a mark" }));
    fireEvent.click(await screen.findByRole("button", { name: "None" }));
    expect(mocks.mutated).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await settle();

    expect(mocks.mutated.mock.calls).toEqual([
      ["workspace.apps.setLook", { mark: { type: "none" }, slug: "slack" }],
    ]);
  });

  it("saves the name before asking in a new chat, which names the account by it", async () => {
    const onOpenChange = show();
    fireEvent.change(nameField(), { target: { value: "Harbor Desk" } });
    fireEvent.click(screen.getByRole("button", { name: "Choose a mark" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Ask Instrument for a picture",
      }),
    );
    await settle();

    expect(mocks.mutated.mock.calls).toEqual([
      ["workspace.apps.setLook", { name: "Harbor Desk", slug: "slack" }],
    ]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mocks.startChat).toHaveBeenCalledWith(
      "Find a picture for my [Slack · Harbor Desk](instrument://app/slack) account in Instrument",
    );
  });
});
