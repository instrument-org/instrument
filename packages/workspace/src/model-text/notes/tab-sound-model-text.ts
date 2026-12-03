import { type TabSound, type TabSoundNews } from "../../types";

/** How `tab list` names a tab's sound after its address; nothing for a silent tab. */
export function tabSoundLabel(state: TabSound["state"]): string | undefined {
  switch (state) {
    case "muted": {
      return "muted";
    }
    case "mutedByPerson": {
      return "muted by the user";
    }
    case "playing": {
      return "playing";
    }
    case "silent": {
      return undefined;
    }
  }
}

/** What `agent-browser mute` or `unmute` prints when it worked. */
export function tabSoundSetModelText({
  muted,
  state,
  tab,
  title,
}: {
  muted: boolean;
  state: TabSound["state"];
  tab: string;
  title: string;
}): string {
  const name = title === "" ? `tab ${tab}` : `tab ${tab} (${title})`;
  if (muted) {
    return `✓ Muted ${name}.\n`;
  }
  return state === "playing"
    ? `✓ Unmuted ${name}. It is playing sound.\n`
    : `✓ Unmuted ${name}. It plays sound aloud once its page makes some.\n`;
}

/** Why `agent-browser unmute` was refused. */
export const TAB_SOUND_REFUSED_MODEL_TEXT =
  "✗ The person muted this tab. Only they can unmute it: ask them to click the speaker on the tab.\n";

/** The line a result ends with for each change to a tab's sound the agent has not been told. */
export function tabSoundNewsModelText(tab: string, news: TabSoundNews): string {
  switch (news) {
    case "mutedByPerson": {
      return `The user muted tab ${tab}. Leave it muted; tell them in your reply if the work needs sound.`;
    }
    case "startedMuted": {
      return `Sound started in tab ${tab}, muted. \`agent-browser unmute\` plays it aloud; do that only when the user asked for sound.`;
    }
    case "unmutedByPerson": {
      return `The user unmuted tab ${tab}. You can mute and unmute it again.`;
    }
  }
}
