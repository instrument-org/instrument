import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type PersonLocation } from "../../schemas/person-location";
import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { createMockServices } from "../../test/helpers/mock-services";
import { recordAsk } from "../chat/asks";
import {
  answerLocationInChat,
  setLocationLevel,
} from "../permissions/location";
import { usePlaces } from "../../test/helpers/use-places";
import { type CapabilityContext } from "./define";
import { LOCATION_ASK_TARGET, locationGet } from "./location";

vi.mock(import("../chat/asks"), () => ({
  recordAsk: vi.fn(() => Promise.resolve("ask-1")),
}));

const LISBON: PersonLocation = {
  city: "Lisbon",
  country: "PT",
  latitude: 38.7,
  longitude: -9.1,
  region: "Lisbon",
  timezone: "Europe/Lisbon",
};

const chatId = ChatIdSchema.parse("chat-a");
let found: PersonLocation | undefined;
const lookUp = vi.fn(() => Promise.resolve(found));
const ctx = {
  asker: { chatId, sessionId: StoreId.newSessionId() },
  chatId,
  services: createMockServices({
    personData: { personLocation: lookUp },
  }),
} as CapabilityContext;

beforeEach(() => {
  found = LISBON;
  lookUp.mockClear();
  vi.mocked(recordAsk).mockClear();
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "location-command-"));
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(rootDir),
    workspaceMachineDir: AbsolutePathSchema.parse(`${rootDir}-machine`),
  });
});

describe("instrument location", () => {
  it("prints the place once the chat may have it", async () => {
    await answerLocationInChat(chatId, "allowed");
    expect(await locationGet.gate?.({}, ctx)).toEqual({ kind: "allowed" });
    expect(locationGet.text(await locationGet.run({}, ctx)))
      .toMatchInlineSnapshot(`
      "The user's approximate location, from this computer's internet address. A VPN can put it somewhere else, so name the place when you use it.
      City: Lisbon
      Region: Lisbon
      Country: Portugal (PT)
      Time zone: Europe/Lisbon
      Coordinates: 38.7, -9.1 (rounded, to about 11 km)"
    `);
  });

  it.each([
    [
      "a not now in this chat",
      () => answerLocationInChat(chatId, "declined"),
      "The user didn't allow their location in this chat. Ask the user where they are (a city is enough) rather than guessing from the time zone.",
    ],
    [
      "Not allowed in Settings",
      () => setLocationLevel("never"),
      "Location is Not allowed in Settings › Permissions, so nothing was looked up. Ask the user where they are (a city is enough) rather than guessing from the time zone.",
    ],
  ])(
    "refuses after %s, telling the agent to ask, and looks nothing up",
    async (_, answer, message) => {
      await answer();
      expect(await locationGet.gate?.({}, ctx)).toEqual({
        kind: "refused",
        message,
      });
      expect(lookUp).not.toHaveBeenCalled();
      expect(recordAsk).not.toHaveBeenCalled();
    },
  );

  it("looks the place up, then puts up the card with the agent's reason", async () => {
    const gate = await locationGet.gate?.(
      { reason: "So I can suggest places near you." },
      ctx,
    );
    expect(gate).toMatchObject({ askId: "ask-1", kind: "card" });
    expect(lookUp).toHaveBeenCalledOnce();
    expect(recordAsk).toHaveBeenCalledWith(
      { ...ctx.asker, reason: "So I can suggest places near you." },
      "location",
      LOCATION_ASK_TARGET,
      undefined,
    );
  });

  describe("with the computer's own position", () => {
    beforeEach(() => {
      found = {
        ...LISBON,
        accuracyMeters: 35,
        latitude: 38.713_912_3,
        longitude: -9.139_4,
      };
    });

    it("asks for the exact location, though the chat allowed an estimate", async () => {
      await answerLocationInChat(chatId, "allowed");
      expect(await locationGet.gate?.({}, ctx)).toMatchObject({ kind: "card" });
      expect(recordAsk).toHaveBeenCalledWith(
        ctx.asker,
        "location",
        LOCATION_ASK_TARGET,
        { exact: true },
      );
    });

    it("asks for it where macOS would still have to be asked, and says nothing of that to the agent", async () => {
      found = { ...LISBON, canBeExact: true };
      await locationGet.gate?.({}, ctx);
      expect(recordAsk).toHaveBeenCalledWith(
        ctx.asker,
        "location",
        LOCATION_ASK_TARGET,
        { exact: true },
      );
      expect(await locationGet.run({}, ctx)).toEqual(LISBON);
    });

    it("takes a no to it in this chat over Settings' yes to an estimate, without asking again", async () => {
      await setLocationLevel("allow");
      await answerLocationInChat(chatId, "declined");
      expect(await locationGet.gate?.({}, ctx)).toMatchObject({
        kind: "refused",
      });
      expect(recordAsk).not.toHaveBeenCalled();
    });

    it("prints it, and how close it is, once allowed", async () => {
      await answerLocationInChat(chatId, "allowed", { exact: true });
      expect(await locationGet.gate?.({}, ctx)).toEqual({ kind: "allowed" });
      expect(locationGet.text(await locationGet.run({}, ctx)))
        .toMatchInlineSnapshot(`
        "The user's exact location, from this computer.
        City: Lisbon
        Region: Lisbon
        Country: Portugal (PT)
        Time zone: Europe/Lisbon
        Coordinates: 38.71391, -9.13940 (within 35 m)"
      `);
    });
  });

  it("asks nothing when the lookup found no place", async () => {
    found = undefined;
    expect(await locationGet.gate?.({}, ctx)).toMatchObject({
      kind: "refused",
    });
    expect(recordAsk).not.toHaveBeenCalled();
  });
});
