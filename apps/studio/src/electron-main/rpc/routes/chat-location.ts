import { base, devOnly } from "@/electron-main/rpc/base";
import {
  chatDeveloperDetailsText,
  chatForAgentText,
} from "@instrument-org/workspace/chats";
import { osName } from "@instrument-org/workspace/device";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/schemas";
import {
  againOnNextRun,
  hostClient,
} from "@/electron-main/lib/workspace-host-client";
import { app, clipboard } from "electron";
import os from "node:os";
import { z } from "zod";

/**
 * Copies what another agent needs to pick up from a chat: what the app is,
 * and each of the chat's folders with what it has. The main process puts the
 * text together and copies it, so a menu item calls this with nothing fetched.
 */
const forAgent = base
  .input(z.object({ id: ChatIdSchema }))
  .handler(async ({ input }) => {
    await clipboard.writeText(
      chatForAgentText(
        await againOnNextRun(() =>
          hostClient().internal.chats.chatPlaces({ chatId: input.id }),
        ),
      ),
    );
  });

/**
 * Copies where a chat's session lives on this computer for a developer to
 * paste to a coding agent: its folders and records, its main thread, the
 * build, and which computer they are on. Behind developer mode, since it
 * names the app's own data.
 */
const developerDetails = devOnly
  .input(z.object({ id: ChatIdSchema, sessionId: StoreId.SessionSchema }))
  .handler(async ({ input }) => {
    const { id, sessionId } = input;
    const [places, startedWith] = await againOnNextRun(() => {
      const { chatInfo, chats } = hostClient().internal;
      return Promise.all([
        chats.chatPlaces({ chatId: id }),
        chatInfo.chatStartedWithApp({ chatId: id }),
      ]);
    });
    await clipboard.writeText(
      chatDeveloperDetailsText(places, {
        app: `${app.getVersion()} (${app.isPackaged ? "packaged" : "development"})`,
        computer: `${await osName()} (${os.arch()}), named ${os.hostname()}`,
        mainThread: sessionId,
        startedWith,
      }),
    );
  });

export const chatLocation = { developerDetails, forAgent };
