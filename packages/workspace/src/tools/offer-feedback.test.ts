import { type WorkspaceAppsConfig } from "../types";
import { okAsync } from "neverthrow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { recordConnection } from "../lib/apps/connection";
import { AppSlugSchema } from "../lib/apps/manifest";
import { createMemoryAppsConfig } from "../lib/apps/memory-config";
import { loadApp, writeApp } from "../lib/apps/store";
import { ChatReads } from "../lib/chat-reads";
import { ownHistory } from "../lib/records/fold";

import {
  FEEDBACK_OFFER_GAP_MS,
  feedbackOfferRefusal,
  lastFeedbackOffer,
  recordFeedbackOffer,
} from "../lib/feedback-offers";
import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../lib/workspace-config";
import { ChatIdSchema } from "../schemas/chat-id";
import { type SessionMessage } from "../schemas/session/message";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { recordingWorkspace } from "../test/helpers/recording-workspace";
import { createMockServices, NO_APP } from "../test/helpers/mock-services";
import { runTool } from "../test/helpers/run-tool";
import { OfferFeedback, offeredIn } from "./offer-feedback";

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();
const services = () =>
  createMockServices({ ...NO_APP, apps, workspace: recordingWorkspace() });

const role = vi.hoisted(() => ({ current: "chat" as "chat" | "task" }));
vi.mock(import("../lib/chat/children"), async (importOriginal) => ({
  ...(await importOriginal()),
  sessionRole: () => role.current,
}));

const model = createMockAIGatewayModel();
const CHAT = ChatIdSchema.parse("2026-10-27-pricing");
const NOW = new Date("2026-10-27T15:00:00Z");

beforeEach(async () => {
  role.current = "chat";
  setWorkspaceConfig({ ...getWorkspaceConfig(), mayOfferFeedback: () => true });
  // The last offer is kept for the workspace on this computer, across tests.
  await recordFeedbackOffer(new Date(0));
});

async function offer(attach?: {
  apps?: string[];
  reportId?: string;
  userAsked?: boolean;
  windowPicture?: boolean;
}) {
  const result = await runTool(
    OfferFeedback,
    {
      chatId: CHAT,
      input: {
        ...attach,
        activity: "Writing up a problem",
        explanation: "The browser tab crashed",
        title: "Zendesk's page crashed the browser tab three times in a row",
        reason:
          "Other sites loaded fine, so this looks like a bug in Instrument.",
        writeup: "The tab crashed each of three times.",
      },
      model,
      signal: AbortSignal.timeout(10_000),
    },
    services(),
  );
  return result._unsafeUnwrap();
}

describe("offer_feedback", () => {
  it("shows a card, then none for days after, across every chat", async () => {
    expect(await offer()).toEqual({ offered: true });
    expect(await offer()).toEqual({ offered: false, reason: "recent" });
  });

  it("shows nothing from a task, which nobody watches", async () => {
    role.current = "task";
    expect(await offer()).toEqual({ offered: false, reason: "background" });
  });

  it("shows nothing once the person turned offers off", async () => {
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      mayOfferFeedback: () => false,
    });
    expect(await offer()).toEqual({ offered: false, reason: "off" });
  });

  describe("when the person asked to send something", () => {
    const card = (output: object) =>
      ({
        parts: [
          { output, state: "output-available", type: "tool-offer_feedback" },
        ],
        role: "assistant",
      }) as unknown as SessionMessage.WithParts;
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("shows the card every time, past every limit, and counts toward none", async () => {
      setWorkspaceConfig({
        ...getWorkspaceConfig(),
        mayOfferFeedback: () => false,
      });
      const last = new Date();
      await recordFeedbackOffer(last);
      vi.spyOn(ChatReads, "history").mockReturnValue(
        okAsync(
          ownHistory([
            card({ offered: true }),
            card({ asked: true, offered: true }),
          ]),
        ),
      );
      const shown = { asked: true, offered: true };
      expect(await offer({ userAsked: true })).toEqual(shown);
      expect(await offer({ userAsked: true })).toEqual(shown);
      expect(await lastFeedbackOffer()).toEqual(last);
      expect(offeredIn([card(shown)])).toBe(false);
    });

    it("takes a report ID as an ask by itself", async () => {
      await recordFeedbackOffer(new Date());
      expect(await offer({ reportId: " K7Q2MXA4HN3W" })).toEqual({
        asked: true,
        offered: true,
        report: "k7q2mxa4hn3w",
      });
    });

    it("shows the card without a report when what it was given isn't an ID", async () => {
      expect(await offer({ reportId: "none", userAsked: true })).toEqual({
        asked: true,
        offered: true,
      });
    });

    it("still shows nothing from a task", async () => {
      role.current = "task";
      expect(await offer({ userAsked: true })).toEqual({
        offered: false,
        reason: "background",
      });
    });
  });

  describe("when an app the directory doesn't list has worked", () => {
    let sites = 0;
    beforeEach(() => {
      apps = createMemoryAppsConfig();
      setWorkspaceConfig({
        ...getWorkspaceConfig(),
        apps,
      });
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });
    /** Sets up a connected web app, at an address no other test suggested. */
    async function connectedApp({ connected = true, name = "Casebook" } = {}) {
      const slug = name.toLowerCase();
      await writeApp({
        guide: "",
        manifest: {
          type: "web",
          url: `https://smith-law.${slug}-${++sites}.com/login`,
        },
        name,
        slug: AppSlugSchema.parse(slug),
      });
      if (connected) {
        await recordConnection(apps, slug, {
          manifestHash: (await loadApp(slug))._unsafeUnwrap().manifestHash,
          status: "connected",
        });
      }
      return slug;
    }
    const suggestion = (...names: string[]) => ({
      offered: true,
      suggestion: {
        apps: names.map((name) => ({
          name,
          site: expect.stringMatching(
            new RegExp(`^${name.toLowerCase()}-\\d+\\.com$`),
          ) as string,
        })),
        name: names.join(" and "),
      },
    });
    const none = { offered: false, reason: "recent" };

    it("suggests every app in one offer, each once, by its site without the person's own address", async () => {
      const last = new Date();
      await recordFeedbackOffer(last);
      const casebook = await connectedApp();
      const tabwise = await connectedApp({ name: "Tabwise" });
      expect(await offer({ apps: [casebook, tabwise, casebook] })).toEqual(
        suggestion("Casebook", "Tabwise"),
      );
      expect(await offer({ apps: [casebook, tabwise] })).toEqual(none);
      expect(await lastFeedbackOffer()).toEqual(last);
      const fieldnote = await connectedApp({ name: "Fieldnote" });
      expect(await offer({ apps: [casebook, fieldnote] })).toEqual(
        suggestion("Fieldnote"),
      );
    });

    it("offers once in a chat, unless the person asks", async () => {
      const used = [await connectedApp()];
      vi.spyOn(ChatReads, "history").mockReturnValue(
        okAsync(
          ownHistory([
            {
              parts: [
                {
                  output: { offered: true, suggestion: { name: "Tabwise" } },
                  state: "output-available",
                  type: "tool-offer_feedback",
                },
              ],
              role: "assistant",
            } as unknown as SessionMessage.WithParts,
          ]),
        ),
      );
      expect(await offer({ apps: used })).toEqual({
        offered: false,
        reason: "this-chat",
      });
      expect(await offer({ apps: used, userAsked: true })).toEqual(
        suggestion("Casebook"),
      );
    });

    it("offers nothing for an app that isn't connected or set up, or with offers off", async () => {
      expect(
        await offer({ apps: [await connectedApp({ connected: false })] }),
      ).toEqual(none);
      expect(await offer({ apps: ["never-set-up"] })).toEqual(none);
      const used = [await connectedApp()];
      setWorkspaceConfig({
        ...getWorkspaceConfig(),
        mayOfferFeedback: () => false,
      });
      expect(await offer({ apps: used })).toEqual(none);
    });

    it("leaves the chat its own offer to report a problem", () => {
      expect(
        offeredIn([
          {
            parts: [
              {
                output: suggestion("Casebook"),
                state: "output-available",
                type: "tool-offer_feedback",
              },
            ],
          } as unknown as SessionMessage.WithParts,
        ]),
      ).toBe(false);
    });
  });

  it.each([
    { ago: 0, mayOffer: true, refusal: "recent" },
    { ago: FEEDBACK_OFFER_GAP_MS - 1, mayOffer: true, refusal: "recent" },
    { ago: FEEDBACK_OFFER_GAP_MS, mayOffer: true, refusal: undefined },
    { ago: undefined, mayOffer: true, refusal: undefined },
    { ago: undefined, mayOffer: false, refusal: "off" },
  ])(
    "refuses an offer $ago ms after the last with offers allowed $mayOffer: $refusal",
    ({ ago, mayOffer, refusal }) => {
      expect(
        feedbackOfferRefusal({
          last: ago === undefined ? undefined : new Date(NOW.getTime() - ago),
          mayOffer,
          now: NOW,
        }),
      ).toBe(refusal);
    },
  );

  it("counts only a call that showed its card as this chat's offer", () => {
    const call = (output: unknown) =>
      ({
        parts: [
          { output, state: "output-available", type: "tool-offer_feedback" },
        ],
      }) as unknown as SessionMessage.WithParts;
    expect(offeredIn([call({ offered: false, reason: "recent" })])).toBe(false);
    expect(offeredIn([call({ offered: true })])).toBe(true);
    expect(offeredIn([call({ offered: true, outcome: "dismissed" })])).toBe(
      true,
    );
  });

  it("attaches the newest window picture taken since the person's message, when asked", async () => {
    const picture = (base64Data: string) => ({
      base64Data,
      height: 600,
      mimeType: "image/png",
      viewHeight: 600,
      viewWidth: 800,
      width: 800,
    });
    const look = (base64Data: string) => ({
      output: { windowPicture: picture(base64Data) },
      state: "output-available",
      type: "tool-bash",
    });
    const messages = [
      { parts: [look("before")], role: "assistant" },
      { parts: [], role: "user" },
      { parts: [look("first"), look("newest")], role: "assistant" },
      {
        parts: [{ output: {}, state: "output-available", type: "tool-bash" }],
        role: "assistant",
      },
    ] as unknown as SessionMessage.WithParts[];
    const read = vi
      .spyOn(ChatReads, "history")
      .mockReturnValue(okAsync(ownHistory(messages)));
    const withBytes = vi
      .spyOn(ChatReads, "withBytes")
      .mockImplementation(({ messages: sent }) => okAsync([...sent]));
    expect(await offer({ windowPicture: true })).toEqual({
      offered: true,
      picture: picture("newest"),
    });
    await recordFeedbackOffer(new Date(0));
    expect(await offer({ windowPicture: false })).toEqual({ offered: true });
    await recordFeedbackOffer(new Date(0));
    read.mockReturnValue(okAsync(ownHistory(messages.slice(0, 2))));
    expect(await offer({ windowPicture: true })).toEqual({ offered: true });
    read.mockRestore();
    withBytes.mockRestore();
  });

  it("never lets what the person did change what the model reads", () => {
    const read = (
      output: Parameters<typeof OfferFeedback.toModelOutput>[0]["output"],
    ) =>
      OfferFeedback.toModelOutput({
        input: {} as never,
        output,
        toolCallId: "test",
      });
    expect(read({ offered: true, outcome: "sent" })).toEqual(
      read({ offered: true }),
    );
  });
});
