import { renderInBrowser } from "@/tests/render-browser";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { ActiveTabProvider } from "@/client/hooks/use-active-tab";

import { useVideoModel } from "@/client/hooks/use-media-model";

import { ImageModelRow, VideoModelRow } from "./media-model-rows";
import { type SettingsAsk, SettingsAskContext } from "./settings-ask";

const uri = (model: string, provider: string, providerConfigId: string) =>
  `${model}?provider=${provider}&providerConfigId=${providerConfigId}`;

const ours = (id: string, maker: string, name: string) => ({
  id: `instrument/${id}`,
  maker,
  name,
  params: {},
  uri: uri(`${maker}/${id}`, "instrument", "instrument"),
});
const auto = ours("auto-image", "instrument", "Auto");
const grokImagine = (account: string) => ({
  id: "grok-imagine-image-2.0",
  maker: "x-ai",
  name: "Grok Imagine 2.0",
  params: {},
  uri: uri("x-ai/grok-imagine-image-2.0", "grok-account", account),
});

/** Instrument and two Grok accounts, as `workspace.imageModels.list` answers. */
const CONNECTED = {
  connections: [
    { id: "instrument", type: "instrument" },
    { displayName: "sam@x.example", id: "grok-a", type: "grok-account" },
    { displayName: "sam@work.example", id: "grok-b", type: "grok-account" },
  ],
  errors: [],
  models: [
    auto,
    ours("chatgpt-image", "openai", "ChatGPT images"),
    ours("nano-banana", "google", "Nano Banana"),
    grokImagine("grok-a"),
    grokImagine("grok-b"),
  ],
};

/** What each query answers, by its path; one left out stays loading. */
const answers = vi.hoisted(() => ({
  call: new Map<string, unknown>(),
  query: new Map<string, unknown>(),
}));
const calls = vi.hoisted(() => [] as { input: unknown; path: string }[]);

/** Whether the workspace's process runs. */
const workspace = vi.hoisted(() => ({ isUp: true }));
vi.mock("@/client/rpc/client", async () => ({
  isWorkspaceUp: () => workspace.isUp,
  onWorkspaceUpChange: () => () => undefined,
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: (path, input) => {
        calls.push({ input, path });
        return answers.call.get(path) ?? null;
      },
      query: (path) => answers.query.get(path),
    },
  ),
}));

const openLogin = vi.hoisted(() => vi.fn());
vi.mock("@/client/atoms/login-modal", () => ({ openLogin }));

beforeEach(() => {
  answers.call.clear();
  answers.query.clear();
  answers.call.set("providerConfig.metadata.list", []);
  calls.length = 0;
  workspace.isUp = true;
  openLogin.mockReset();
});

/** Each model saved, in order. */
const saved = () => calls.filter(({ path }) => path.endsWith(".setModelURI"));

describe("ImageModelRow", () => {
  it("stores a second Grok account's model, chosen from the account menu, with that account's id", async () => {
    answers.query.set("auth.live.hasToken", true);
    answers.query.set("workspace.imageModels.live.list", CONNECTED);
    answers.query.set("workspace.imageModels.live.modelURI", auto.uri);
    const screen = await renderInBrowser(<ImageModelRow />);

    const trigger = screen.getByRole("combobox", { name: "Image model" });
    await expect.element(trigger).toHaveTextContent("Auto");
    await userEvent.click(trigger);
    // Instrument's list, one line a model, with Auto recommended.
    await expect
      .element(page.getByRole("option", { name: "Auto Recommended (chosen)" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("option", { name: "Nano Banana" }))
      .toBeVisible();

    await userEvent.click(
      page.getByRole("button", { name: "Grok account models" }),
    );
    await userEvent.click(
      page.getByRole("button", { name: "Account: sam@x.example" }),
    );
    await userEvent.click(
      page.getByRole("menuitemcheckbox", { name: "sam@work.example" }),
    );
    await userEvent.click(
      page.getByRole("option", { name: "Grok Imagine 2.0" }),
    );

    expect(saved()).toEqual([
      {
        input: { modelURI: grokImagine("grok-b").uri },
        path: "workspace.imageModels.setModelURI",
      },
    ]);
  });

  it("can't be changed while the workspace's process is down", async () => {
    workspace.isUp = false;
    answers.query.set("auth.live.hasToken", true);
    answers.query.set("workspace.imageModels.live.list", CONNECTED);
    answers.query.set("workspace.imageModels.live.modelURI", auto.uri);
    const screen = await renderInBrowser(<ImageModelRow />);
    const trigger = screen.getByRole("combobox", { name: "Image model" });
    await expect.element(trigger).toHaveTextContent("Auto");
    await expect.element(trigger).toBeDisabled();
  });

  it("makes Instrument's first model the image model once signed in, and leaves a key's to the sheet", async () => {
    answers.query.set("auth.live.hasToken", false);
    answers.query.set("workspace.imageModels.live.list", {
      connections: [],
      errors: [],
      models: [],
    });
    const screen = await renderInBrowser(<ImageModelRow />);
    const trigger = screen.getByRole("combobox", { name: "Image model" });
    await userEvent.click(trigger);
    await userEvent.click(page.getByRole("button", { name: "Add a provider" }));
    const finish = openLogin.mock.lastCall?.[1] as () => void;

    answers.call.set("workspace.imageModels.list", {
      ...CONNECTED,
      connections: [{ firstModelURI: "a-key", id: "key", type: "google" }],
    });
    finish();
    answers.call.set("workspace.imageModels.list", {
      ...CONNECTED,
      connections: [
        { firstModelURI: "a-key", id: "key", type: "google" },
        { firstModelURI: auto.uri, id: "instrument", type: "instrument" },
      ],
    });
    finish();
    await vi.waitFor(() => {
      expect(saved()).toEqual([
        {
          input: { modelURI: auto.uri },
          path: "workspace.imageModels.setModelURI",
        },
      ]);
    });
  });

  it("offers the newer release of a replaced model in a line under the row, and lists it under Older versions", async () => {
    const google = (id: string, name: string, replacedBy?: string) => ({
      id,
      maker: "google",
      name,
      params: {},
      ...(replacedBy && { replacedBy }),
      uri: uri(`google/${id}`, "google", "google-key"),
    });
    const nanoBanana2 = google(
      "gemini-3.1-flash-image",
      "Nano Banana 2",
      "gemini-nano-banana-3",
    );
    const nanoBanana3 = google("gemini-nano-banana-3", "Nano Banana 3");
    answers.query.set("auth.live.hasToken", true);
    answers.query.set("workspace.dismissals.live.list", {});
    answers.query.set("workspace.imageModels.live.list", {
      connections: [{ id: "google-key", type: "google" }],
      errors: [],
      models: [
        nanoBanana3,
        google("gemini-3.1-flash-lite-image", "Nano Banana 2 Lite"),
        nanoBanana2,
      ],
    });
    answers.query.set("workspace.imageModels.live.modelURI", nanoBanana2.uri);
    const screen = await renderInBrowser(<ImageModelRow />);

    await expect
      .element(screen.getByText("Nano Banana 3 is available"))
      .toBeVisible();
    await userEvent.click(
      screen.getByRole("combobox", { name: "Image model" }),
    );
    expect(
      [...document.querySelectorAll("[data-slot=command-list] > *")].map(
        (row) => row.textContent,
      ),
    ).toEqual([
      "Latest",
      "Nano Banana 3",
      "Nano Banana 2 Lite",
      "Older versions",
      "Nano Banana 2(chosen)",
    ]);
    await userEvent.keyboard("{Escape}");

    await userEvent.click(screen.getByRole("button", { name: "Switch" }));
    expect(saved()).toEqual([
      {
        input: { modelURI: nanoBanana3.uri },
        path: "workspace.imageModels.setModelURI",
      },
    ]);
  });

  it("reads None with nothing that makes images, and offers the trial and Add a provider", async () => {
    answers.query.set("auth.live.hasToken", false);
    answers.query.set("billing.offer", {
      trial: { available: true, cardRequired: false, days: 7 },
    });
    answers.query.set("workspace.imageModels.live.list", {
      connections: [],
      errors: [],
      models: [],
    });
    const screen = await renderInBrowser(<ImageModelRow />);

    const trigger = screen.getByRole("combobox", { name: "Image model" });
    await expect.element(trigger).toHaveTextContent("None");
    await userEvent.click(trigger);
    await expect.element(page.getByText("No image model yet")).toBeVisible();
    await userEvent.click(
      page.getByRole("button", { name: "Start free trial" }),
    );
    expect(openLogin).toHaveBeenLastCalledWith(
      { instrumentOnly: true },
      expect.any(Function),
    );

    await userEvent.click(trigger);
    await userEvent.click(page.getByRole("button", { name: "Add a provider" }));
    expect(openLogin).toHaveBeenLastCalledWith(
      { makes: "image" },
      expect.any(Function),
    );
  });
});

describe("VideoModelRow", () => {
  const row = () => page.getByRole("combobox", { name: "Video model" });

  it("is there only once something connected makes videos", async () => {
    answers.query.set("workspace.videoModels.live.list", {
      connections: [],
      errors: [],
      models: [],
    });
    await renderInBrowser(
      <>
        <VideoModelRow />
        <p>Drawn</p>
      </>,
    );
    await expect.element(page.getByText("Drawn")).toBeVisible();
    expect(row().query()).toBeNull();
  });

  it("opens Add a video provider once for each link to it with nothing connected", async () => {
    answers.query.set("workspace.videoModels.live.list", {
      connections: [],
      errors: [],
      models: [],
    });
    // In the page once the list is read, in the same draw as the row's.
    const Read = () => !useVideoModel().picker.isLoading && <p>Read</p>;
    const read = () => page.getByText("Read");
    const rowAsked = (ask: SettingsAsk, isActive = true) => (
      <ActiveTabProvider isActive={isActive}>
        <SettingsAskContext value={ask}>
          <VideoModelRow />
          <Read />
        </SettingsAskContext>
      </ActiveTabProvider>
    );
    const first: SettingsAsk = { n: 1, setting: "video-model" };
    // A tab behind another waits until it is up.
    const screen = await renderInBrowser(rowAsked(first, false));
    await expect.element(read()).toBeVisible();
    expect(openLogin).not.toHaveBeenCalled();
    await screen.rerender(rowAsked(first));
    await vi.waitFor(() => {
      expect(openLogin).toHaveBeenCalledExactlyOnceWith(
        { makes: "video" },
        expect.any(Function),
      );
    });
    // Leaving Settings and coming back isn't another ask.
    await screen.unmount();
    const again = await renderInBrowser(rowAsked(first));
    await expect.element(read()).toBeVisible();
    expect(openLogin).toHaveBeenCalledTimes(1);
    await again.rerender(rowAsked({ n: 2, setting: "video-model" }));
    await vi.waitFor(() => {
      expect(openLogin).toHaveBeenCalledTimes(2);
    });
    await again.rerender(rowAsked({ n: 3, setting: "image-model" }));
    expect(openLogin).toHaveBeenCalledTimes(2);
  });

  it("leads a long catalog with the models it recommends, and saves the one picked", async () => {
    const video = (id: string, name: string, recommended?: true) => ({
      id: `maker/${id}`,
      maker: "google",
      name,
      params: {},
      ...(recommended && { recommended }),
      uri: uri(`google/${id}`, "openrouter", "or"),
    });
    const plain = video("plain", "Plain Video");
    answers.query.set("workspace.videoModels.live.list", {
      connections: [{ id: "or", type: "openrouter" }],
      errors: [],
      models: [plain, video("omni", "Omni", true)],
    });
    answers.query.set(
      "workspace.videoModels.live.modelURI",
      video("omni", "").uri,
    );
    await renderInBrowser(<VideoModelRow />);

    await expect.element(row()).toHaveTextContent("Omni");
    await userEvent.click(row());
    const list = page.getByRole("listbox");
    await expect
      .element(list)
      .toHaveTextContent("RecommendedOmni(chosen)More modelsPlain Video");
    await userEvent.click(page.getByRole("option", { name: "Plain Video" }));
    expect(saved()).toEqual([
      {
        input: { modelURI: plain.uri },
        path: "workspace.videoModels.setModelURI",
      },
    ]);
  });
});
