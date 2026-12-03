# Let the agent set what one click undoes, and let the person's choice win

When something about a tab is seen by the person, stays inside that tab and comes back with one click (its sound, its zoom, ad blocking in it), the agent gets a command to set it and is told its state, rather than a card asking the person first or a rule forbidding it. An ask makes the person approve something they could undo faster than they could answer it, and a ban takes away work they want, like a chat that plays music for them. Told the state and given the control, the agent does the right thing most of the time. What the person sets themselves wins: a command that would undo it is refused with the reason, so the agent says so in words instead of retrying, and the person changing it back hands it back to the agent.

**Applies when:** adding anything the agent can change about a tab or page that the person can also change, or deciding whether a new one needs an ask.

- Sound: a tab is muted while an agent works in it unless sound was already playing, and the agent unmutes it with `agent-browser unmute` when the person asked for music. Every speaker is a button for the person, and the agent's unmute of a tab the person muted is refused.
- Ad blocking: the agent turns it off in its chat's tabs with `agent-browser adblock off` when a page breaks, and the person's own setting for every page wins.
- Zoom: the app zooms a narrow page out to its desktop layout for the agent, the result says so, the address field shows it with a way to undo it, and the page goes back to the person's zoom once out of sight.

**Not:** for anything that reaches past the tab or that a click cannot take back. The microphone and camera, folders, sign-ins and a site's notifications stay asks ([Permissions are folders and apps](permissions-are-folders-and-apps.md)). Not for what takes over the person's screen: full screen moves their window to a Space of its own and a floating video sits over their other apps, so each needs the person's own input in the tab. Not a reason to give the agent state the person cannot see.

**Sources:**
- Agent tab sound: no ask card, an agent command and a refusal after the person's mute, landed `c75516dab` (2026-12-03).
- `agent-browser adblock`, landed `d68324e9d` (2026-10-04).
- Narrow pages zoomed out for the agent, landed `905be22d9` (2026-12-03).
- Full screen only on the person's own input, landed `bf888508d` (2026-10-21).
