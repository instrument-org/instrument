import { okAsync } from "neverthrow";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { type Workspace } from "../workspace";
import { ChatIdSchema } from "../../schemas/chat-id";
import { newDeviceId } from "../records/device-id";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { readDismissals } from "../dismissals";
import { workspacePlaces } from "../workspace-places";
import {
  accountSignedIn,
  type MediaSession,
  startSignInWake,
  videoProviderConnected,
  waitForConnection,
} from "./sign-in-wake";
import { enqueueWake } from "./wake-queue";
import { createMockServices } from "../../test/helpers/mock-services";

vi.mock(import("./wake-queue"), async (importOriginal) => ({
  ...(await importOriginal()),
  enqueueWake: vi.fn(),
}));
vi.mock(import("../dismissals"), async (importOriginal) => ({
  ...(await importOriginal()),
  readDismissals: vi.fn(),
}));

type Message = SessionMessage.WithParts;

// Only what the wake looks at: each message's id and role and its parts'
// types, ids and outputs. The rest of a stored message is beside the point.
const said = (role: "assistant" | "user", ...parts: object[]) =>
  ({ id: StoreId.newMessageId(), parts, role }) as unknown as Message;

const image = (output: object) => ({
  metadata: { id: StoreId.newPartId() },
  output,
  state: "output-available",
  type: "tool-generate_image",
});
const failed = (errorType: string) =>
  image({
    errorType,
    state: "failure",
    ...(errorType === "refused" && { refusal: { code: "trial-ended" } }),
  });
const typed = { text: "Make it darker", type: "text" };
const woken = { data: { waitedFor: "image" }, type: "data-signedIn" };

const histories = new Map<StoreId.Session, Message[]>();
let writtenOn = newDeviceId();

function session(...messages: Message[]): MediaSession {
  const asked = {
    chatId: ChatIdSchema.parse(`chat-${histories.size}`),
    sessionId: StoreId.newSessionId(),
  };
  histories.set(asked.sessionId, messages);
  return asked;
}

/**
 * The sessions a sign-in woke. Nothing under the wake here leaves the
 * microtask queue, so it is over by the next macrotask.
 */
async function wokenBy(forImage?: MediaSession) {
  accountSignedIn(forImage);
  await new Promise((resolve) => setImmediate(resolve));
  return vi.mocked(enqueueWake).mock.calls.map(([{ sessionId }]) => sessionId);
}

beforeAll(() => {
  vi.spyOn(ChatReads, "history").mockImplementation(({ sessionId }) =>
    okAsync({ messages: histories.get(sessionId) ?? [] } as never),
  );
  vi.spyOn(ChatReads, "writers").mockImplementation(() =>
    okAsync(
      new Map([...histories.values()].flat().map(({ id }) => [id, writtenOn])),
    ),
  );
  startSignInWake(createMockServices({ workspace: {} as Workspace }));
});

beforeEach(() => {
  vi.mocked(enqueueWake).mockReset();
  vi.mocked(readDismissals).mockReset().mockResolvedValue({});
  writtenOn = workspacePlaces().deviceId;
});

describe("a sign-in from an image's card", () => {
  it.each<[string, Message[], boolean]>([
    [
      "after the person went on to other things",
      [
        said("assistant", failed("no-image-model")),
        said("user", typed),
        said("assistant", { text: "Done.", type: "text" }),
      ],
      true,
    ],
    [
      "after another connection failed to make the image since",
      [
        said("assistant", failed("no-image-model")),
        said("assistant", failed("api-call")),
      ],
      true,
    ],
    [
      "after the image was made",
      [
        said("assistant", failed("no-image-model")),
        said("user", typed),
        said("assistant", image({ state: "success" })),
      ],
      false,
    ],
  ])("%s", async (_label, messages, wakes) => {
    // Nothing is marked as waiting, as after a relaunch.
    const asked = session(...messages);
    expect(await wokenBy(asked)).toEqual(wakes ? [asked.sessionId] : []);
  });

  it("wakes nothing for a chat whose agent runs on another computer", async () => {
    const asked = session(said("assistant", failed("no-image-model")));
    writtenOn = newDeviceId();
    expect(await wokenBy(asked)).toEqual([]);
  });

  it("wakes the session once, and leaves another chat the person moved on from", async () => {
    const asked = session(
      said("assistant", failed("no-image-model")),
      said("user", typed),
    );
    const movedOn = session(
      said("assistant", failed("no-image-model")),
      said("user", typed),
    );
    waitForConnection("image", asked);
    waitForConnection("image", movedOn);
    expect(await wokenBy(asked)).toEqual([asked.sessionId]);
  });
});

describe("a sign-in from anywhere else", () => {
  it.each<[string, Message[], boolean]>([
    [
      "while the chat still waits",
      [said("user", typed), said("assistant", failed("no-image-model"))],
      true,
    ],
    [
      "after the person wrote",
      [said("assistant", failed("no-image-model")), said("user", typed)],
      false,
    ],
    [
      "after a note woke the chat, which is not the person writing",
      [said("assistant", failed("no-image-model")), said("user", woken)],
      true,
    ],
    [
      "after a later image was made",
      [
        said("assistant", failed("no-image-model")),
        said("assistant", image({ state: "success" })),
      ],
      false,
    ],
    [
      "after Instrument refused the image for the plan",
      [said("assistant", failed("refused"))],
      false,
    ],
  ])("%s", async (_label, messages, wakes) => {
    const asked = session(...messages);
    waitForConnection("image", asked);
    expect(await wokenBy()).toEqual(wakes ? [asked.sessionId] : []);
  });

  it("leaves an image the person answered Not now", async () => {
    const part = failed("no-image-model");
    const asked = session(said("assistant", part));
    waitForConnection("image", asked);
    vi.mocked(readDismissals).mockResolvedValue({
      [`image-offer/${part.metadata.id}`]: { at: 1 },
    });
    expect(await wokenBy()).toEqual([]);
  });
});

describe("a provider that makes videos", () => {
  const video = (output: object) => ({
    ...image(output),
    type: "tool-generate_video",
  });
  const unmade = () => video({ errorType: "no-video-model", state: "failure" });

  it("wakes the session waiting for a video, and none waiting for an image", async () => {
    const asked = session(said("assistant", unmade()));
    const forImage = session(said("assistant", failed("no-image-model")));
    waitForConnection("video", asked);
    waitForConnection("image", forImage);
    videoProviderConnected();
    await new Promise((resolve) => setImmediate(resolve));
    expect(vi.mocked(enqueueWake).mock.calls).toMatchObject([
      [
        {
          part: { data: { waitedFor: "video" }, type: "data-signedIn" },
          sessionId: asked.sessionId,
        },
      ],
    ]);
  });

  it("wakes it once when the card's sign-in is heard both ways", async () => {
    const asked = session(said("assistant", unmade()));
    waitForConnection("video", asked);
    vi.mocked(enqueueWake).mockImplementation(({ part }) => {
      histories.get(asked.sessionId)?.push(said("user", part));
      return Promise.resolve();
    });
    videoProviderConnected();
    videoProviderConnected(asked);
    await new Promise((resolve) => setImmediate(resolve));
    expect(enqueueWake).toHaveBeenCalledTimes(1);
  });
});
