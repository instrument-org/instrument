import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SkillOffer } from "./skill-offer";

const { mocks } = vi.hoisted(() => ({
  mocks: {
    ask: vi.fn(),
    offer: vi.fn<() => Promise<unknown>>(),
  },
}));

vi.mock("@/client/rpc/client", () => ({
  rpcClient: {
    skillOffers: {
      at: {
        queryOptions: ({ input }: { input: unknown }) => ({
          queryFn: mocks.offer,
          queryKey: ["at", input],
        }),
      },
    },
    workspace: {
      skill: {
        list: {
          queryOptions: (options: object) => ({
            ...options,
            queryFn: () => Promise.resolve([{ id: "docx", name: "docx" }]),
            queryKey: ["skills"],
          }),
        },
      },
    },
  },
}));

vi.mock("./context", async (importOriginal) => {
  const { createContext } = await import("react");
  return {
    ...(await importOriginal<object>()),
    WindowContext: createContext({ ask: mocks.ask }),
  };
});

const skill = (name: string) => ({
  description: `Work with ${name} files.`,
  name,
  source: `https://github.com/acme/tools/tree/HEAD/${name}`,
});

function show(url: string) {
  return renderWithProviders(
    <SkillOffer tabId="tab-1" url={url}>
      <div>App offer</div>
    </SkillOffer>,
  );
}

describe("SkillOffer", () => {
  beforeEach(() => {
    mocks.ask.mockReset();
    mocks.offer.mockReset();
  });

  it("offers a page's one skill in place of the app offer, and asks a chat to add it", async () => {
    mocks.offer.mockResolvedValue({
      from: "acme/tools",
      skills: [skill("pdf")],
    });
    show("https://github.com/acme/tools/tree/main/pdf");
    expect(screen.queryByText("App offer")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Add skill" }));
    expect(mocks.ask).toHaveBeenCalledWith(
      "Add the skill at https://github.com/acme/tools/tree/HEAD/pdf to my skills.",
      { from: "tab-1" },
    );
    expect(screen.queryByRole("button", { name: "Add skill" })).toBeNull();
  });

  it("counts a repository's skills the workspace doesn't have, and adds the ones chosen", async () => {
    mocks.offer.mockResolvedValue({
      from: "acme/tools",
      skills: [skill("pdf"), skill("docx"), skill("xlsx")],
    });
    show("https://github.com/acme/tools");
    expect(await screen.findByText("2 skills in acme/tools")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Choose…" }));
    const list = await screen.findByRole("dialog");
    fireEvent.click(within(list).getByRole("checkbox", { name: /xlsx/ }));
    fireEvent.click(within(list).getByRole("checkbox", { name: /pdf/ }));
    fireEvent.click(within(list).getByRole("button", { name: "Add 2 skills" }));
    expect(mocks.ask.mock.calls[0]?.[0]).toMatchInlineSnapshot(`
      "Add these skills to my skills:
      - pdf: https://github.com/acme/tools/tree/HEAD/pdf
      - xlsx: https://github.com/acme/tools/tree/HEAD/xlsx"
    `);
  });

  it("leaves the app offer up on a page with no skill", async () => {
    mocks.offer.mockResolvedValue(null);
    show("https://github.com/acme/tools");
    expect(await screen.findByText("App offer")).toBeTruthy();
  });

  it("keeps the app offer up on other pages while it looks", () => {
    mocks.offer.mockReturnValue(new Promise(() => {}));
    show("https://blog.example/post");
    expect(screen.getByText("App offer")).toBeTruthy();
  });

  it("goes with Not now", async () => {
    mocks.offer.mockResolvedValue({
      from: "acme/tools",
      skills: [skill("pdf")],
    });
    show("https://github.com/acme/tools/tree/main/pdf");
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("button", { name: "Add skill" })).toBeNull();
    expect(screen.queryByText("App offer")).toBeNull();
  });
});
