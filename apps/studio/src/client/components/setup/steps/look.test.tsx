import { type PageAfterSetup } from "@/shared/setup";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { LookStep } from "./look";

const main = vi.hoisted(() => ({ page: null as null | PageAfterSetup }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    setup: {
      live: {
        page: {
          experimental_liveOptions: () => ({
            queryFn: () => Promise.resolve(main.page),
            queryKey: ["page"],
          }),
        },
      },
    },
  }),
}));

vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => {}, theme: "light" }),
}));

// Setup's pages slide unless the system asks for less motion, which jsdom
// can't say.
Object.defineProperty(window, "matchMedia", {
  configurable: true,
  value: () => ({ addEventListener: () => {}, matches: true }),
});

it.each([
  { button: "Open Instrument", page: null, shown: [] },
  {
    button: "Start the guide",
    shown: ["Repot a fern", "Guide · 1 step"],
    page: { guide: { steps: 1 }, picture: null, title: "Repot a fern" },
  },
  {
    button: "Open the page",
    shown: ["Fern notes", "Instrument page"],
    page: { guide: null, picture: null, title: "Fern notes" },
  },
])("ends setup on $button", async ({ button, page, shown }) => {
  main.page = page;
  const onFinish = vi.fn();
  renderWithProviders(
    <LookStep
      hold={() => {}}
      isLast
      isNewStepOnly={false}
      onContinue={() => {}}
      onFinish={onFinish}
      step="look"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.click(await screen.findByRole("button", { name: button }));
  expect(onFinish).toHaveBeenCalledOnce();
  for (const words of shown) {
    screen.getByText(words);
  }
});
