import { studioModalAtom } from "@/client/atoms/studio-modal";
import { type ChatId } from "@instrument-org/workspace/client";

/** The scheduled chat whose instructions are open (`null` when none), read by `<ScheduleInstructionsModal />` at the window root. */
export const scheduleInstructionsModalAtom = studioModalAtom<{
  chatId: ChatId;
}>();
