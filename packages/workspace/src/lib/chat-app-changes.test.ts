import { type WorkspaceAppsConfig } from "../types";
import { describe, expect, it, onTestFinished } from "vitest";
import { z } from "zod";

import { ChatReads } from "./chat-reads";
import { ChatIdSchema } from "../schemas/chat-id";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { type ToldApps, ToldAppsSchema } from "../schemas/told";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { forgetApps, seedApp } from "../test/helpers/seed-app";
import { AppSlugSchema } from "./apps/manifest";
import { createMemoryAppsConfig } from "./apps/memory-config";
import { loadApp, writeApp } from "./apps/store";
import {
  appEventsBetween,
  appsToldByTurn,
  appWakeNote,
  currentChatApps,
  detectChatAppChanges,
} from "./chat-app-changes";
import { DeviceIdSchema } from "./records/device-id";
import { ChatWrites } from "./chat-writes";

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();

const MAC = DeviceIdSchema.parse("dev_MAC00000");
const PC = DeviceIdSchema.parse("dev_PC000000");

/** A baseline that told the session of the apps in `told`. */
function baseline(
  sessionId: StoreId.Session,
  told: ToldApps,
): SessionMessage.ContextWithParts {
  const id = StoreId.newMessageId();
  const createdAt = new Date();
  return {
    id,
    metadata: {
      agentName: "instrument",
      apps: told,
      createdAt,
      realRole: "user",
      sessionId,
    },
    parts: [
      {
        metadata: {
          createdAt,
          id: StoreId.newPartId(),
          messageId: id,
          sessionId,
        },
        state: "done",
        text: "<apps>…</apps>",
        type: "text",
      },
    ],
    role: "session-context",
  };
}

describe("detectChatAppChanges", () => {
  it("tells this computer's connections whole on the first message here, then nothing", async () => {
    const { chatId } = createMockChatConfig(
      ChatIdSchema.parse("app-other-computer"),
    );
    const sessionId = StoreId.newSessionId();
    await ChatWrites.startSession(chatId, {
      createdAt: new Date(),
      id: sessionId,
    });
    apps = createMemoryAppsConfig();
    await writeApp({
      guide: "",
      manifest: {
        auth: { kind: "none" },
        type: "mcp",
        url: "https://mcp.example.com/mcp",
      },
      name: "Elsewhere",
      slug: AppSlugSchema.parse("elsewhere"),
    });
    // Told on another computer, where the app is connected; not connected on
    // this one.
    const here = await currentChatApps(apps);
    const there = Object.fromEntries(
      Object.entries(here).map(([slug, app]) => [
        slug,
        { ...app, connected: true, device: MAC },
      ]),
    );
    await ChatWrites.saveMessageWithParts(baseline(sessionId, there), chatId);

    const detect = async () =>
      detectChatAppChanges({
        apps,
        history: (
          await ChatReads.history({ chatId, sessionId })
        )._unsafeUnwrap(),
        messageId: StoreId.newMessageId(),
        sessionId,
      });
    const first = await detect();
    expect(first?.type === "data-appEvent" && first.data).toMatchObject({
      apps: { elsewhere: { connected: false } },
      carried: true,
      events: [],
      otherComputer: true,
    });
    if (first?.type !== "data-appEvent") {
      throw new Error("expected an app note");
    }
    const id = first.metadata.messageId;
    await ChatWrites.saveMessageWithParts(
      {
        id,
        metadata: { createdAt: new Date(), sessionId },
        parts: [first],
        role: "user",
      },
      chatId,
    );

    expect(await detect()).toBeUndefined();
  });

  it("tells a further connection of an app made mid-chat once, as its own", async () => {
    onTestFinished(forgetApps);
    const { chatId } = createMockChatConfig(
      ChatIdSchema.parse("app-further-way"),
    );
    const sessionId = StoreId.newSessionId();
    await ChatWrites.startSession(chatId, {
      createdAt: new Date(),
      id: sessionId,
    });
    apps = createMemoryAppsConfig();
    await seedApp("asana", {
      name: "Asana",
      setup: {
        auth: { kind: "oauth" },
        type: "mcp",
        url: "https://mcp.asana.com/v2/mcp",
      },
    });
    const told = await currentChatApps(apps);
    // An app with one connection is told as it was before any had more, so
    // the chats told of it hear nothing.
    expect(told["asana"]).not.toHaveProperty("ways");
    await ChatWrites.saveMessageWithParts(baseline(sessionId, told), chatId);

    await seedApp("asana.api", {
      name: "Asana",
      setup: {
        auth: { kind: "bearer" },
        test: { path: "/users/me" },
        type: "api",
        url: "https://app.asana.com/api/1.0",
      },
    });
    const manifestHash = (await loadApp("asana.api"))._unsafeUnwrap()
      .manifestHash;
    await apps.connections.change("asana.api", () => ({
      account: "sam@example.com",
      manifestHash,
      status: "connected",
      updatedAt: 1,
    }));

    const detect = async () =>
      detectChatAppChanges({
        apps,
        history: (
          await ChatReads.history({ chatId, sessionId })
        )._unsafeUnwrap(),
        messageId: StoreId.newMessageId(),
        sessionId,
      });
    const first = await detect();
    if (first?.type !== "data-appEvent") {
      throw new Error("expected an app note");
    }
    expect(first.data).toMatchObject({
      apps: {
        asana: {
          connected: false,
          ways: {
            api: { account: "sam@example.com", api: true, connected: true },
          },
        },
      },
      events: [
        {
          account: "sam@example.com",
          api: true,
          event: "connected",
          name: "Asana",
          slug: "asana.api",
        },
      ],
    });
    expect(first.data.events).toHaveLength(1);
    await ChatWrites.saveMessageWithParts(
      {
        id: first.metadata.messageId,
        metadata: { createdAt: new Date(), sessionId },
        parts: [first],
        role: "user",
      },
      chatId,
    );

    expect(await detect()).toBeUndefined();
  });

  it("is read by a build that knows of one connection an app", () => {
    const entry = {
      connected: true,
      device: MAC,
      fingerprint: "a",
      name: "Asana",
    };
    const told = ToldAppsSchema.parse({
      asana: { ...entry, ways: { api: { api: true, connected: false } } },
    });
    expect(told["asana"]?.ways).toEqual({
      api: { api: true, connected: false },
    });

    // The entry as v3.1.17 and the releases before it read one, kept as it
    // was: a chat's records are read by them too.
    const released = z.record(
      z.string(),
      z.object({
        account: z.string().optional(),
        connected: z.boolean(),
        device: DeviceIdSchema.optional(),
        fingerprint: z.string(),
        name: z.string(),
        signedInFrom: z.enum(["app", "external"]).optional(),
        web: z.string().optional(),
      }),
    );
    expect(released.parse(told)).toEqual({ asana: entry });
  });
});

describe("appWakeNote", () => {
  it("tells every change since the session was last told, beside the answer", async () => {
    const { chatId } = createMockChatConfig(
      ChatIdSchema.parse("app-wake-note"),
    );
    const sessionId = StoreId.newSessionId();
    await ChatWrites.startSession(chatId, {
      createdAt: new Date(),
      id: sessionId,
    });
    apps = createMemoryAppsConfig();
    for (const [slug, name] of [
      ["wake-linear", "Linear"],
      ["wake-notion", "Notion"],
    ] as const) {
      await writeApp({
        guide: "",
        manifest: {
          auth: { kind: "none" },
          type: "mcp",
          url: "https://mcp.example.com/mcp",
        },
        name,
        slug: AppSlugSchema.parse(slug),
      });
    }
    const hashOf = async (slug: string) =>
      (await loadApp(slug))._unsafeUnwrap().manifestHash;
    const linearHash = await hashOf("wake-linear");
    await apps.connections.change("wake-linear", () => ({
      manifestHash: linearHash,
      status: "connected",
      updatedAt: 1,
    }));
    await ChatWrites.saveMessageWithParts(
      baseline(sessionId, await currentChatApps(apps)),
      chatId,
    );
    // Linear is disconnected in Settings, which wakes nobody; then the user
    // signs in to Notion from the chat's card.
    await apps.connections.remove("wake-linear");
    const notionHash = await hashOf("wake-notion");
    await apps.connections.change("wake-notion", () => ({
      manifestHash: notionHash,
      status: "connected",
      updatedAt: 2,
    }));

    const note = await appWakeNote({
      apps,
      chatId,
      events: [{ event: "connected", name: "Notion", slug: "wake-notion" }],
      sessionId,
    });

    expect(note._unsafeUnwrap().events).toEqual([
      { event: "connected", name: "Notion", slug: "wake-notion" },
      { event: "disconnected", name: "Linear", slug: "wake-linear" },
    ]);
  });

  it("still tells an app disconnected meanwhile, beside an answer about its key at a further address", async () => {
    const { chatId } = createMockChatConfig(
      ChatIdSchema.parse("app-wake-hosts"),
    );
    const sessionId = StoreId.newSessionId();
    await ChatWrites.startSession(chatId, {
      createdAt: new Date(),
      id: sessionId,
    });
    apps = createMemoryAppsConfig();
    await writeApp({
      guide: "",
      manifest: {
        auth: { kind: "none" },
        type: "mcp",
        url: "https://mcp.example.com/mcp",
      },
      name: "Linear",
      slug: AppSlugSchema.parse("wake-linear"),
    });
    const manifestHash = (await loadApp("wake-linear"))._unsafeUnwrap()
      .manifestHash;
    await apps.connections.change("wake-linear", () => ({
      manifestHash,
      status: "connected",
      updatedAt: 1,
    }));
    await ChatWrites.saveMessageWithParts(
      baseline(sessionId, await currentChatApps(apps)),
      chatId,
    );
    await apps.connections.remove("wake-linear");
    const answer = {
      event: "declined" as const,
      hosts: ["https://uploads.example.com"],
      name: "Linear",
      slug: "wake-linear",
    };

    const note = await appWakeNote({
      apps,
      chatId,
      events: [answer],
      sessionId,
    });

    expect(note._unsafeUnwrap().events).toEqual([
      answer,
      { event: "disconnected", name: "Linear", slug: "wake-linear" },
    ]);
  });
});

describe("appEventsBetween", () => {
  it.each([
    [
      "an app taken away",
      { slack: { connected: true, fingerprint: "a", name: "Slack" } },
      {},
      [{ event: "removed", name: "Slack", slug: "slack" }],
    ],
    [
      "a connection lost",
      { linear: { connected: true, fingerprint: "a", name: "Linear" } },
      { linear: { connected: false, fingerprint: "a", name: "Linear" } },
      [{ event: "disconnected", name: "Linear", slug: "linear" }],
    ],
    [
      "a web app signed in",
      {
        drive: {
          connected: false,
          fingerprint: "a",
          name: "Drive",
          web: "https://drive.google.com",
        },
      },
      {
        drive: {
          connected: true,
          fingerprint: "a",
          name: "Drive",
          web: "https://drive.google.com",
        },
      },
      [
        {
          event: "connected",
          name: "Drive",
          slug: "drive",
          web: "https://drive.google.com",
        },
      ],
    ],
    // The conversation's own turns are told already (`appsToldByTurn`), so
    // one that turns up here was set up elsewhere.
    [
      "an app set up, not yet connected",
      {},
      { notion: { connected: false, fingerprint: "a", name: "Notion" } },
      [{ event: "added", name: "Notion", slug: "notion" }],
    ],
    [
      "an app whose folder changed",
      { linear: { connected: true, fingerprint: "a", name: "Linear" } },
      { linear: { connected: true, fingerprint: "b", name: "Linear" } },
      [{ event: "changed", name: "Linear", slug: "linear" }],
    ],
    [
      "nothing",
      { a: { connected: true, fingerprint: "a", name: "A" } },
      { a: { connected: true, fingerprint: "a", name: "A" } },
      [],
    ],
    [
      "an app disconnected and signed in again, by its account",
      {
        a: { account: "Work", connected: true, fingerprint: "a", name: "A" },
        b: { account: "Work", connected: true, fingerprint: "b", name: "B" },
        // Named since, with the same sign-in.
        c: { connected: true, fingerprint: "c", name: "C" },
      },
      {
        a: { connected: true, fingerprint: "a", name: "A" },
        b: { account: "Club", connected: true, fingerprint: "B", name: "B" },
        c: { account: "Work", connected: true, fingerprint: "c", name: "C" },
      },
      [
        { event: "connected", name: "A", slug: "a" },
        { account: "Club", event: "connected", name: "B", slug: "b" },
      ],
    ],
    // Connections are each computer's own, so one computer's against
    // another's is no change.
    [
      "no change of connection between two computers",
      {
        a: { connected: true, device: MAC, fingerprint: "a", name: "A" },
        b: { connected: false, device: MAC, fingerprint: "b", name: "B" },
      },
      {
        a: { connected: false, device: PC, fingerprint: "a", name: "A" },
        b: { connected: true, device: PC, fingerprint: "b", name: "B" },
      },
      [],
    ],
  ])("tells %s", (_case, before, after, expected) => {
    expect(appEventsBetween(before, after)).toEqual(expected);
  });
});

describe("appEventsBetween, for an app with several connections", () => {
  const app = (ways: ToldApps[string]["ways"], device = MAC): ToldApps => ({
    asana: {
      connected: true,
      device,
      fingerprint: "a",
      name: "Asana",
      ...(ways && { ways }),
    },
  });
  const API = { api: true as const, name: "Asana", slug: "asana.api" };
  const on = { api: true as const, connected: true };
  const off = { api: true as const, connected: false };

  it.each([
    [
      "one connected since",
      app({ api: off }),
      app({ api: on }),
      [{ ...API, event: "connected" }],
    ],
    [
      "one signed in as someone else",
      app({ api: { ...on, account: "sam@example.com" } }),
      app({ api: { ...on, account: "club@example.com" } }),
      [{ ...API, account: "club@example.com", event: "connected" }],
    ],
    [
      "one that stopped working",
      app({ api: on }),
      app({ api: off }),
      [{ ...API, event: "disconnected" }],
    ],
    [
      "one added and waiting, of an app told with none",
      app(undefined),
      app({ api: off }),
      [{ ...API, event: "added" }],
    ],
    [
      "one taken away",
      app({ api: off }),
      app(undefined),
      [{ ...API, event: "removed" }],
    ],
    [
      "those of an app new to the chat, after it",
      {},
      app({ tools: { connected: true } }),
      [
        { event: "connected", name: "Asana", slug: "asana" },
        { event: "connected", name: "Asana", slug: "asana.tools" },
      ],
    ],
    // One removed with its app is the app's own line.
    [
      "an app removed with its connections",
      app({ api: on }),
      {},
      [{ event: "removed", name: "Asana", slug: "asana" }],
    ],
    // Set up on the computer it waits on alone, so this one lacks nothing.
    [
      "nothing of one waiting on another computer",
      app({ api: off }),
      app(undefined, PC),
      [],
    ],
    [
      "one connected on another computer and set up nowhere since",
      app({ api: on }),
      app(undefined, PC),
      [{ ...API, event: "removed" }],
    ],
    [
      "nothing of one standing otherwise on another computer",
      app({ api: on }),
      app({ api: off }, PC),
      [],
    ],
  ])("tells %s", (_case, before, after, expected) => {
    expect(appEventsBetween(before, after)).toEqual(expected);
  });
});

describe("appsToldByTurn", () => {
  it("tells only the account the turn touched, not another of its service", async () => {
    createMockChatConfig(ChatIdSchema.parse("app-turn-accounts"));
    apps = createMemoryAppsConfig();
    onTestFinished(forgetApps);
    const setup = (user: number) => ({
      service: "gmail",
      type: "web",
      url: `https://mail.google.com/mail/u/${user}/`,
    });
    await seedApp("gmail", { name: "Gmail", setup: setup(0) });
    await seedApp("gmail-2", { name: "Gmail", setup: setup(1) });
    const gone = { connected: true, fingerprint: "a", name: "Gmail" };

    const told = await appsToldByTurn({
      apps,
      slugs: ["gmail-2", "gmail-3"],
      told: { gmail: gone, "gmail-3": gone },
    });

    expect(Object.keys(told ?? {})).toEqual(["gmail-2", "gmail-3"]);
    expect(told?.["gmail-2"]).toMatchObject({ name: "Gmail" });
    expect(told?.["gmail-3"]).toBeNull();
  });
});
