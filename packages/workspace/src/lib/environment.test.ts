import {
  AIGatewayModelURI,
  AIGatewayProviderConfig,
} from "@instrument-org/ai-gateway/schemas";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChatReads } from "./chat-reads";
import { ownHistory } from "./records/fold";
import { type Environment } from "../schemas/environment";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { ChatIdSchema } from "../schemas/chat-id";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { ChatWrites } from "./chat-writes";
import {
  currentEnvironment,
  detectEnvironmentChange,
  environmentChange,
  lastToldEnvironment,
} from "./environment";
import {
  environmentChangeModelNote,
  NO_IMAGE_MODEL_TEXT,
  NO_VIDEO_MODEL_TEXT,
} from "../model-text/context/environment-model-text";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";
import { createMockServices, NO_APP } from "../test/helpers/mock-services";

const MAC: Environment = {
  computer: "macOS (darwin 25.6.0)",
  homeFolder: "/Users/mytop",
  outputFolder: "/Users/mytop/Instrument",
  platform: "darwin",
  timeZone: "America/Chicago",
  workspaceSkillsFolder: "/Users/mytop/Instrument/.instrument/skills",
};

const sessionId = StoreId.newSessionId();

function baseline(environment?: Environment): SessionMessage.ContextWithParts {
  const id = StoreId.newMessageId();
  const createdAt = new Date();
  return {
    id,
    metadata: {
      agentName: "instrument",
      createdAt,
      ...(environment && { environment }),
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
        text: "<system_info>…</system_info>",
        type: "text",
      },
    ],
    role: "session-context",
  };
}

function noted(change: Partial<Environment>): SessionMessage.UserWithParts {
  const id = StoreId.newMessageId();
  const createdAt = new Date();
  return {
    id,
    metadata: { createdAt, sessionId },
    parts: [
      {
        data: change,
        metadata: {
          createdAt,
          id: StoreId.newPartId(),
          messageId: id,
          sessionId,
        },
        type: "data-environmentChange",
      },
    ],
    role: "user",
  };
}

describe("environmentChange", () => {
  it("is nothing when every fact matches", () => {
    expect(environmentChange(MAC, { ...MAC })).toBeUndefined();
  });

  it("carries only the facts that differ, at their new values", () => {
    expect(
      environmentChange(MAC, {
        ...MAC,
        computer: "macOS (darwin 26.0.0)",
        timeZone: "Europe/Lisbon",
      }),
    ).toEqual({ computer: "macOS (darwin 26.0.0)", timeZone: "Europe/Lisbon" });
  });

  it("tells Local Network only once it is off, or no longer off", () => {
    const off = "Local Network access is off.";
    expect(
      environmentChange(MAC, { ...MAC, localNetwork: "" }),
    ).toBeUndefined();
    expect(environmentChange(MAC, { ...MAC, localNetwork: off })).toEqual({
      localNetwork: off,
    });
    expect(
      environmentChange(
        { ...MAC, localNetwork: off },
        { ...MAC, localNetwork: "" },
      ),
    ).toEqual({ localNetwork: "" });
  });
});

describe("lastToldEnvironment", () => {
  it("lays every note since the baseline over what it recorded, in order", () => {
    const messages = [
      baseline(MAC),
      noted({ timeZone: "Europe/Lisbon" }),
      noted({ homeFolder: "/c/Users/windows-user", platform: "win32" }),
    ];

    expect(lastToldEnvironment(ownHistory(messages))).toEqual({
      ...MAC,
      homeFolder: "/c/Users/windows-user",
      platform: "win32",
      timeZone: "Europe/Lisbon",
    });
  });

  it("ignores a note from before the baseline, which the baseline already holds", () => {
    const early = noted({ timeZone: "Asia/Tokyo" });

    expect(lastToldEnvironment(ownHistory([early, baseline(MAC)]))).toEqual(
      MAC,
    );
  });

  it("is unknown for a baseline from before it recorded the computer", () => {
    expect(lastToldEnvironment(ownHistory([baseline()]))).toBeUndefined();
  });
});

describe("currentEnvironment", () => {
  // What the image model takes depends on the setting on this computer, so it
  // is told here rather than in the tool's definition.
  it("names the image model Settings picks and what it takes", async () => {
    const { chatId, services } = createMockChatConfig(
      ChatIdSchema.parse("env-image"),
    );
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      getAIProviderConfigs: () => [],
      imageModelURI: undefined,
    });
    expect(
      (await currentEnvironment(chatId, undefined, services)).imageOptions,
    ).toBe(NO_IMAGE_MODEL_TEXT);
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      getAIProviderConfigs: () => [
        AIGatewayProviderConfig.Schema.parse({
          apiKey: "key",
          cacheIdentifier: "test",
          id: "image-capable",
          type: "openai",
        }),
      ],
      imageModelURI: () =>
        Promise.resolve(
          AIGatewayModelURI.Schema.parse(
            "openai/gpt-image-2.6-sunburst?provider=openai&providerConfigId=image-capable",
          ),
        ),
    });
    expect((await currentEnvironment(chatId, undefined, services)).imageOptions)
      .toMatchInlineSnapshot(`
      "The image model is GPT Image 2.6 Sunburst on OpenAI, which the user picks at [Image model](instrument://settings/image-model).
      The selected image model takes:
      - aspectRatio: one of 1:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9, 21:9, 1:2, 2:1, 1:3, 3:1
      - background: one of auto, opaque, transparent
      - quality: one of auto, low, medium, high, xhigh, max
      Other values are ignored."
    `);
  });
});

describe("the video options where the models come from a provider's catalog", () => {
  let connections = 0;
  const catalog = (durations: number[]) =>
    Response.json({
      data: [
        {
          generate_audio: true,
          id: "x-ai/grok-imagine-video-1.5",
          name: "xAI: Grok Imagine Video 1.5",
          supported_aspect_ratios: ["16:9"],
          supported_durations: durations,
          supported_resolutions: ["720p"],
        },
      ],
    });

  /** The one connection, the video model set on it, and its lists kept as the app keeps them. */
  function connect() {
    const lists = new Map<string, never[]>();
    const cache = {
      read: (id: string) => lists.get(id),
      write: (id: string, models: unknown[]) => {
        lists.set(id, models as never[]);
      },
    };
    // A key of its own, since a list read with one is kept in memory for it.
    const openrouter = AIGatewayProviderConfig.Schema.parse({
      apiKey: `key-${++connections}`,
      cacheIdentifier: "openrouter-cache",
      id: "openrouter-config",
      type: "openrouter",
    });
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      getAIProviderConfigs: () => [openrouter],
      imageModelCache: cache,
      imageModelURI: () => Promise.resolve(undefined),
      videoModelCache: cache,
      videoModelURI: () =>
        Promise.resolve(
          AIGatewayModelURI.Schema.parse(
            "x-ai/grok-imagine-video-1.5?provider=openrouter&providerConfigId=openrouter-config",
          ),
        ),
    });
    return lists;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      getAIProviderConfigs: () => [],
      imageModelCache: undefined,
      imageModelURI: undefined,
      videoModelCache: undefined,
      videoModelURI: undefined,
    });
  });

  it("are told without waiting for the provider, from the list last read", async () => {
    const lists = connect();
    let answer: (response: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            answer = resolve;
          }),
      ),
    );

    // Never read: what the app knows of the model stands in.
    const first = await currentEnvironment(
      undefined,
      undefined,
      createMockServices(NO_APP),
    );
    expect(first.videoOptions).toContain("- duration: 1 to 15 seconds");

    // The read that send started is there for the next one.
    answer(catalog([4, 8]));
    await vi.waitFor(() => expect(lists.size).toBe(1));
    expect(
      (
        await currentEnvironment(
          undefined,
          undefined,
          createMockServices(NO_APP),
        )
      ).videoOptions,
    ).toContain("- duration: 4, 8 seconds");
  });

  it("stay as a chat was told them while the list is not read yet", async () => {
    connect();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(catalog([4, 8])));
    await currentEnvironment(undefined, undefined, createMockServices(NO_APP));
    const told = await vi.waitFor(async () => {
      const environment = await currentEnvironment(
        undefined,
        undefined,
        createMockServices(NO_APP),
      );
      expect(environment.videoOptions).toContain("4, 8 seconds");
      return environment;
    });

    connect();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    expect(
      environmentChange(
        told,
        await currentEnvironment(undefined, told, createMockServices(NO_APP)),
      ),
    ).toBeUndefined();
    // What it was told of another model says nothing about this one.
    expect(
      environmentChange(
        { ...told, videoOptions: NO_VIDEO_MODEL_TEXT },
        await currentEnvironment(
          undefined,
          {
            ...told,
            videoOptions: NO_VIDEO_MODEL_TEXT,
          },
          createMockServices(NO_APP),
        ),
      )?.videoOptions,
    ).toContain("Grok Imagine Video 1.5 on OpenRouter");
  });
});

describe("environmentChangeModelNote", () => {
  it("tells a move to a Windows computer with that platform's guidance", () => {
    expect(
      environmentChangeModelNote({
        computer: "Windows (win32 10.0.26200)",
        homeFolder: "/c/Users/windows-user",
        outputFolder: "/c/Users/windows-user/Instrument",
        platform: "win32",
        workspaceSkillsFolder:
          "/c/Users/windows-user/Instrument/.instrument/skills",
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      These facts about the computer changed since the system information above was written, which they supersede:
      - The computer: Windows (win32 10.0.26200)
      - The user's home folder: \`/c/Users/windows-user\`
      - Their Files folder (\`$INSTRUMENT_FILES\`): \`/c/Users/windows-user/Instrument\`
      - The workspace's skills folder (\`$INSTRUMENT_WORKSPACE_SKILLS\`): \`/c/Users/windows-user/Instrument/.instrument/skills\`
      Paths named earlier in this conversation may belong to the computer it ran on before; check one before you rely on it.
      The shell spells a Windows path the POSIX way (\`C:\\Users\\sam\` is \`/c/Users/sam\`); when you name a path to the user, write it the Windows way. Paths you pass a program as arguments are converted, but paths written inside a script's own code are not: write those the Windows way. \`/tmp\` in the shell is the temp folder (\`%TEMP%\`); a script gets it from its language (\`tempfile.gettempdir()\`, \`os.tmpdir()\`, \`$env:TEMP\`) rather than writing \`/tmp\`. \`tasklist\` lists every process on the computer; a program you start (PowerShell's \`Get-Process\` included) may see only its own. A Markdown link in your reply can open a page of the system's settings: [Open Sound settings](ms-settings:sound). Whenever the user would change a setting themselves (a permission, notifications, an input level, a display), link its page and say what to change there. A setting only an administrator changes (the time zone, sharing, the firewall) goes through a bash call with \`admin: true\`, which runs in Windows PowerShell: never sudo, and never ask for the user's password. If they don't allow it, link its page. A Markdown link to another app's own address opens that app the same way, where it is installed: \`[Daily note](obsidian://open?vault=Notes&file=Daily)\`, \`[the standup channel](slack://channel?team=T123&id=C456)\`.
      </instrument-system-note>"
    `);
  });

  it("points paths named before a workspace move at the new folders", () => {
    expect(
      environmentChangeModelNote({
        outputFolder: "/Volumes/Archive/Instrument/Files",
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      These facts about the computer changed since the system information above was written, which they supersede:
      - Their Files folder (\`$INSTRUMENT_FILES\`): \`/Volumes/Archive/Instrument/Files\`
      Paths named earlier in this conversation, such as the files the user sent, may point where these folders were before; look under the new ones instead.
      </instrument-system-note>"
    `);
  });

  it("tells the commands and image options this computer has now", () => {
    expect(
      environmentChangeModelNote({
        commands: "Your shell on this computer also has `ps`, `top`.",
        imageOptions:
          "Optional image parameters supported by the selected model, passed as a `parameters` object:\n- quality: one of low, high",
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      These facts about the computer changed since the system information above was written, which they supersede:
      - Commands beyond the bash tool's list:
      Your shell on this computer also has \`ps\`, \`top\`.
      - For \`generate_image\`: Optional image parameters supported by the selected model, passed as a \`parameters\` object:
      - quality: one of low, high
      </instrument-system-note>"
    `);
    expect(environmentChangeModelNote({ commands: "" })).toContain(
      "Your shell has only the commands the bash tool lists.",
    );
  });

  it("leaves out the warning about old paths when only the time zone moved", () => {
    expect(environmentChangeModelNote({ timeZone: "Europe/Lisbon" }))
      .toMatchInlineSnapshot(`
        "
        <instrument-system-note>
        These facts about the computer changed since the system information above was written, which they supersede:
        - Time zone: Western European Time
        </instrument-system-note>"
      `);
  });
});

describe("detectEnvironmentChange", () => {
  let chats = 0;

  /**
   * Stores what `history` returns for the computer this test runs on, then
   * asks what the next message should note. In a chat of its own, so the
   * session holds the history this case wrote and no other's.
   */
  async function detect(
    history: (here: Environment) => SessionMessage.WithParts[],
  ) {
    const { chatId, services } = createMockChatConfig(
      ChatIdSchema.parse(`environment-${++chats}`),
    );
    await ChatWrites.startSession(chatId, {
      createdAt: new Date(),
      id: sessionId,
    });
    const here = await currentEnvironment(undefined, undefined, services);
    for (const message of history(here)) {
      await ChatWrites.saveMessageWithParts(message, chatId);
    }
    const result = await detectEnvironmentChange({
      history: (await ChatReads.history({ chatId, sessionId }))._unsafeUnwrap(),
      chatId,
      messageId: StoreId.newMessageId(),
      services,
      sessionId,
    });
    return { here, part: result };
  }

  it("notes the facts that differ from what the chat was told on another computer", async () => {
    const { here, part } = await detect((current) => [
      baseline({
        ...current,
        computer: MAC.computer,
        homeFolder: MAC.homeFolder,
      }),
    ]);

    expect(part?.type).toBe("data-environmentChange");
    expect(part?.type === "data-environmentChange" && part.data).toEqual({
      computer: here.computer,
      homeFolder: here.homeFolder,
    });
  });

  it("says nothing once a note has told the computer it runs on", async () => {
    const { part } = await detect((current) => [
      baseline({ ...current, computer: MAC.computer }),
      noted({ computer: current.computer }),
    ]);

    expect(part).toBeUndefined();
  });
});
