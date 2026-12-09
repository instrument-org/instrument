import { describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { withTestRecords } from "../../test/helpers/with-test-records";
import { at, DEVICE_A, sessionId } from "./test-records";

const records = withTestRecords({ device: DEVICE_A });

const ROUNDS = Number(process.env.SETTINGS_RACE_ROUNDS ?? 40);

/** A small deterministic generator, so a failing round can be run again. */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

function tick(random: () => number): Promise<void> {
  const turns = Math.floor(random() * 4);
  let waited = Promise.resolve();
  for (let turn = 0; turn < turns; turn++) {
    waited = waited.then(
      () =>
        new Promise<void>((resolve) => {
          setImmediate(resolve);
        }),
    );
  }
  return waited;
}

describe("a new chat's settings while its folder is looked at", () => {
  // A look at a new chat's folder (`takeArrival`) catches the held chat up
  // while its first settings are still being written, as the composer's
  // first send writes the project, the model and the choice.
  it("keeps every setting written in the held chat", async () => {
    const { service } = records;
    const lost: string[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      const random = seeded(round + 1);
      const chatId = ChatIdSchema.parse(`settings-race-${round}`);
      const session = sessionId(1);
      await service.startSession(chatId, { createdAt: at(0), id: session });
      const catchUps: Promise<unknown>[] = [];
      const writes = (async () => {
        await service.setting(chatId, session, {
          field: "project",
          value: "top_01M323608Y5YP6NT3WK8WFHNGH",
        });
        await tick(random);
        await service.setting(chatId, session, {
          field: "model",
          value: `openai/gpt-6.2-sol?provider=chatgpt-account&providerConfigId=01M5W5ZTKDBPHB0YNFAW3VG5F6&round=${round}`,
        });
        await service.setting(chatId, session, {
          field: "choice",
          value: null,
        });
      })();
      for (let look = 0; look < 6; look++) {
        await tick(random);
        catchUps.push(service.catchUp(chatId));
      }
      await writes;
      await Promise.all(catchUps);
      const read = await service.read(chatId);
      const settings = read.chat.sessions.find(
        ({ id }) => id === session,
      )?.settings;
      if (!settings?.model || !settings.project) {
        lost.push(
          `round ${round}: ${JSON.stringify(Object.keys(settings ?? {}))}`,
        );
      }
    }
    expect(lost).toEqual([]);
  });
});
