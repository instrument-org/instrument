import { draftsAtom } from "@/client/drafts/store";
import { isUntouched } from "@/shared/drafts";
import { type ChatId } from "@instrument-org/workspace/client";
import { useAtomValue } from "jotai";

import { type ClosedGroup } from "./closed-groups";
import { DraftWord } from "./draft-word";
import { leadTabOf } from "./group-leads";
import { GroupRowLines } from "./group-row-lines";
import { RowSourcesContext, useRowSources } from "./row-half";
import { draftOfTab } from "@/shared/window/tab-model";

/**
 * A closed tab group's two lines, as the sidebar's row showed it. One that
 * goes by a draft still there has the draft's words and the word Draft at
 * the title's end, as a chat with a reply waiting does; one the person never
 * wrote in (`isUntouched`) has its words alone.
 */
export function ClosedGroupLines({
  chatTitles,
  sides,
}: {
  chatTitles: Map<ChatId, string>;
  sides: ClosedGroup["sides"];
}) {
  const { chats } = useRowSources();
  // Every draft, since no open tab names a closed one's.
  const drafts = useAtomValue(draftsAtom);
  const lead = draftOfTab(leadTabOf(sides, undefined));
  const draft = drafts.find((each) => each.id === lead);
  return (
    <RowSourcesContext value={{ chats, drafts }}>
      <GroupRowLines
        chatTitles={chatTitles}
        end={draft && !isUntouched(draft) && <DraftWord />}
        isOnScreen={false}
        sides={sides}
      />
    </RowSourcesContext>
  );
}
