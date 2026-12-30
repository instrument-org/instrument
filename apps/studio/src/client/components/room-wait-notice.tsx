import { ChatBox, ChatBoxActions, ChatBoxHead, ChatBoxLine } from "./chat-box";
import { Button } from "./ui/button";
import { useOpenExternalLink } from "../hooks/use-open-external-link";
import { osConventions } from "../lib/utils";
import { HardDriveIcon } from "@phosphor-icons/react/HardDrive";

/** A chat whose reply waits for room on a full disk, and goes on by itself once there is some. */
export function RoomWaitNotice({
  drive,
}: {
  /** The disk's drive on Windows, as `C:`. */
  drive: string | undefined;
}) {
  const openExternalLink = useOpenExternalLink();
  const storage = osConventions().storageSettings;
  return (
    <ChatBox>
      <ChatBoxHead icon={<HardDriveIcon />} title="Your disk is full">
        <ChatBoxLine>
          {drive
            ? `Free up some space on ${drive} and this chat will continue.`
            : "Free up some space and this chat will continue."}
        </ChatBoxLine>
      </ChatBoxHead>
      {storage && (
        <ChatBoxActions>
          <Button
            onClick={() => {
              openExternalLink(storage.url);
            }}
            size="compact"
            variant="brand"
          >
            {storage.label}
          </Button>
        </ChatBoxActions>
      )}
    </ChatBox>
  );
}
