import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SettingChangesNote } from "./setting-changes-note";

const { suggestion, undoChanges, values } = vi.hoisted(() => ({
  suggestion: { isOn: false },
  undoChanges: vi.fn(),
  values: { here: true, now: {} as Record<string, string> },
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    preferences: {
      live: {
        get: {
          experimental_liveOptions: () => ({
            queryFn: () => ({}),
            queryKey: ["preferences"],
          }),
        },
      },
    },
    workspace: {
      settings: {
        live: {
          suggestNextMessage: {
            experimental_liveOptions: () => ({
              queryFn: () => suggestion.isOn,
              queryKey: ["suggestion"],
            }),
          },
        },
        undoChanges: { call: undoChanges },
        values: {
          queryOptions: (options: { queryKey: unknown[] }) => ({
            queryFn: () => (values.here ? { ...values.now } : null),
            queryKey: options.queryKey,
          }),
        },
      },
    },
  }),
}));

const changes = [
  {
    after: { label: "Dark", value: "dark" },
    before: { label: "System", value: "system" },
    id: "theme",
    link: "instrument://settings/theme",
    title: "Theme",
  },
];

beforeEach(() => {
  values.here = true;
  values.now.theme = "dark";
  undoChanges.mockReset();
});

describe("SettingChangesNote", () => {
  it("shows each setting's value before and after, and undoes them", async () => {
    undoChanges.mockResolvedValue({ skipped: 0, undone: 1 });
    renderWithProviders(<SettingChangesNote changes={changes} />);
    expect(screen.getByText("Changed a setting")).toBeDefined();
    expect(screen.getByText("System → Dark")).toBeDefined();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Undone")).toBeDefined();
    expect(undoChanges).toHaveBeenCalledWith({ changes });
  });

  it("strikes only what went back, and undoes what is left again", async () => {
    values.now = { displays: "mirror", theme: "dark" };
    const displays = {
      after: { label: "Mirrored", value: "mirror" },
      before: { label: "Extended", value: "extend" },
      id: "displays",
      title: "Displays",
    };
    undoChanges.mockResolvedValue({
      left: ["displays"],
      skipped: 1,
      undone: 1,
    });
    renderWithProviders(
      <SettingChangesNote changes={[...changes, displays]} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await vi.waitFor(() => {
      expect(screen.getByText("System → Dark").className).toContain(
        "line-through",
      );
    });
    expect(screen.getByText("Extended → Mirrored").className).not.toContain(
      "line-through",
    );
    undoChanges.mockResolvedValue({ left: [], skipped: 0, undone: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Undone")).toBeDefined();
    expect(undoChanges).toHaveBeenLastCalledWith({ changes: [displays] });
  });

  it("says they are another computer's, with no Undo", async () => {
    values.here = false;
    renderWithProviders(<SettingChangesNote changes={changes} />);
    expect(
      await screen.findByText("Changed a setting on another computer"),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("takes Undo away once the workspace's own setting is changed elsewhere", async () => {
    values.now = { "suggest-next-message": "off" };
    const { queryClient } = renderWithProviders(
      <SettingChangesNote
        changes={[
          {
            after: { label: "Off", value: "off" },
            before: { label: "On", value: "on" },
            id: "suggest-next-message",
            title: "Suggest a next message",
          },
        ]}
      />,
    );
    await screen.findByRole("button", { name: "Undo" });
    values.now = { "suggest-next-message": "on" };
    queryClient.setQueryData(["suggestion"], true);
    await vi.waitFor(() => {
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });
  });

  it("offers no Undo once the person changed it themselves", async () => {
    values.now.theme = "light";
    renderWithProviders(<SettingChangesNote changes={changes} />);
    await vi.waitFor(() => {
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });
  });

  it("offers no Undo for a change that can't be set back", async () => {
    values.now = { wallpaper: "new.png" };
    const card = (undoable?: false) => (
      <SettingChangesNote
        changes={[
          {
            after: { label: "new.png", value: "new.png" },
            before: { label: "Pictures", value: "Pictures" },
            id: "wallpaper",
            title: "Wallpaper",
            ...(undoable === false && { undoable }),
          },
        ]}
      />
    );
    const { queryClient, rerender } = renderWithProviders(card());
    await screen.findByRole("button", { name: "Undo" });
    rerender(card(false));
    // Until the value, read again for the new card, is in.
    await act(() =>
      vi.waitFor(() => {
        expect(queryClient.isFetching()).toBe(0);
      }),
    );
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});
