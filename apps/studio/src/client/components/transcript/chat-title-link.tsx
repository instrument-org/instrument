import { ChatIdSchema } from "@instrument-org/workspace/client";
import { useContext } from "react";

import { cn } from "@/client/lib/utils";
import { chatHref } from "@/shared/window/window-href";

import { ScreenLinkButton } from "../screen-link-button";
import { WindowContext } from "../window/context";

/**
 * Another chat named by its title within a line, which opens it. Outside the
 * app window there is nowhere to open it, and the title is plain words.
 */
export function ChatTitleLink({
  chat: named,
  className,
  title,
}: {
  chat: string;
  className?: string;
  title: string;
}) {
  const appWindow = useContext(WindowContext);
  const chat = ChatIdSchema.safeParse(named);
  return appWindow && chat.success ? (
    <ScreenLinkButton
      className={cn(
        "text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground",
        className,
      )}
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
  );
}
