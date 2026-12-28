import {
  ChatIdSchema,
  type SessionMessagePart,
} from "@instrument-org/workspace/client";
import { useContext } from "react";

import { ScreenLinkButton } from "../screen-link-button";
import { WindowContext } from "../window/context";
import { chatHref } from "@/shared/window/window-href";

/**
 * The quiet line under a chat's opening message when Instrument wrote it in
 * another chat, naming that chat, whose title opens it. Outside the app
 * window there is nowhere to open it, and the title is plain words.
 */
export function StartedFromLine({
  part,
}: {
  part: Extract<SessionMessagePart.DataPart, { type: "data-startedFromChat" }>;
}) {
  const appWindow = useContext(WindowContext);
  const chat = ChatIdSchema.safeParse(part.data.chat);
  const title = part.data.title;
  return (
    <p className="flex justify-end pr-1 text-xs text-muted-foreground select-none">
      <span className="min-w-0 truncate">
        Started from{" "}
        {appWindow && chat.success ? (
          <ScreenLinkButton
            className="text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground"
            href={chatHref(chat.data)}
            open={() => {
              appWindow.openScreen(chatHref(chat.data));
            }}
            title={title}
          >
            {title}
          </ScreenLinkButton>
        ) : (
          <span className="text-foreground">{title}</span>
        )}
      </span>
    </p>
  );
}
