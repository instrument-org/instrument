import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SkillOffer } from "./skill-offer";

const { mocks } = vi.hoisted(() => ({
  mocks: {
    ask: vi.fn(),
    offer: vi.fn<() => Promise<unknown>>(),
  },
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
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
  }),
}));

vi.mock("./context", async (importOriginal) => {
  const { createContext } = await import("react");
  return {
    ...(await importOriginal<object>()),
    WindowContext: createContext({ ask: mocks.ask }),
  };
});

const skill = (name: string) => ({
  name,
  source: `https://github.com/acme/tools/tree/main/${name}`,
});
const SOURCE = "https://github.com/acme/tools";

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
      source: SOURCE,
    });
    show("https://github.com/acme/tools/tree/main/pdf");
    expect(screen.queryByText("App offer")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Add skill" }));
    expect(mocks.ask).toHaveBeenCalledWith(
      'Add the "pdf" skill from https://github.com/acme/tools/tree/main/pdf to my skills.',
      { from: "tab-1" },
    );
    expect(screen.queryByRole("button", { name: "Add skill" })).toBeNull();
  });

  it("counts a repository's skills the workspace doesn't have, and asks a chat to add those", async () => {
    mocks.offer.mockResolvedValue({
      from: "acme/tools",
      skills: [skill("pdf"), skill("docx"), skill("xlsx")],
      source: SOURCE,
    });
    show("https://github.com/acme/tools");
    expect(
      await screen.findByText("2 skills you don’t have in acme/tools"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add skills" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add all" }));
    expect(mocks.ask).toHaveBeenCalledWith(
      'Add these skills from https://github.com/acme/tools to my skills: "pdf", "xlsx".',
      { from: "tab-1" },
    );
  });

  it("counts a repository's skills as they are when the workspace has none of them", async () => {
    mocks.offer.mockResolvedValue({
      from: "acme/tools",
      skills: [skill("pdf"), skill("xlsx")],
      source: SOURCE,
    });
    show("https://github.com/acme/tools");
    expect(await screen.findByText("2 skills in acme/tools")).toBeTruthy();
  });

  it("offers a repository an install command names, without its skills", async () => {
    mocks.offer.mockResolvedValue({ from: "acme/tools", source: SOURCE });
    show("https://blog.example/post");
    expect(await screen.findByText("Skills from acme/tools")).toBeTruthy();
    expect(screen.queryByText("App offer")).toBeNull();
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
      source: SOURCE,
    });
    show("https://github.com/acme/tools/tree/main/pdf");
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("button", { name: "Add skill" })).toBeNull();
    expect(screen.queryByText("App offer")).toBeNull();
  });
});
