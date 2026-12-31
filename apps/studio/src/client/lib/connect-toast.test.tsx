import { editPlanAccountModalAtom } from "@/client/atoms/edit-plan-account-modal";
import { getDefaultStore } from "jotai";
import { beforeEach, expect, it, vi } from "vitest";

const shown = vi.hoisted(() => vi.fn());
vi.mock("./toast", () => ({ toast: { error: vi.fn(), success: shown } }));

import { showConnectToast } from "./connect-toast";

const account = { id: "claude-account-a", label: "sam@harborline.example" };
const actionOf = (
  input: Omit<Parameters<typeof showConnectToast>[0], "outcome">,
  of?: typeof account & { name?: string },
) => {
  showConnectToast(
    { ...input, outcome: { account: of, kind: "ready" } },
    "claude",
  );
  return (shown.mock.lastCall?.[1] as { action?: { onClick: () => void } })
    .action;
};

beforeEach(() => {
  getDefaultStore().set(editPlanAccountModalAtom, null);
});

it("offers to name an account just added beside others", () => {
  actionOf({ isNewAccount: true }, account)?.onClick();
  expect(getDefaultStore().get(editPlanAccountModalAtom)).toEqual({
    id: account.id,
    provider: "claude",
  });
});

it.each([
  ["the only account", { isNewAccount: true }, undefined],
  ["one signed in to again", { isNewAccount: false }, account],
  [
    "one with a name",
    { isNewAccount: true },
    { ...account, label: "Work", name: "Work" },
  ],
])("offers no name for %s", (_which, input, of) => {
  expect(actionOf(input, of)).toBeFalsy();
});
