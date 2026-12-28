# The side panel opens for finding chats, whatever was closed before

**Context.** A review of when the sidebar and the side panel show found six places where one opened, or failed to come back, against what the person last did. Three are kept as they are, because the panel and the sidebar are how a person finds what they had open.

**Decision.** Kept:

- **A new tab group starts with the side panel open, even just after the person closed it in another.** The panel is where earlier chats are found, and the new group is the only place a person learns that. Losing track of old chats is worse than closing the panel again.
- **Picking a chat in the panel that is open in another group shows that group with its panel open, even where it had been closed.** The panel is a way in of its own: a person looking for a chat goes from one to the next, and the list has to stay in view as they do, whether or not each chat is already open.
- **A new window opens with the sidebar out, even from a window where it is hidden.** The sidebar is the window's structure, and a person who lost it may get it back this way.

Changed:

- **Hiding the sidebar gives its room to the group.** It brings the side panel back only if the sidebar opening is what took the panel's room. Otherwise the panel waits until it is asked for or the window has room for both.
- **A floating panel closes when the tab up changes.** It does not come back beside the group once there is room.
- **A tab group brought back has its side panel as it closed.**

**Rejected.**

- Starting a new group the way the person last left the panel: someone who closed it once would never see their earlier chats beside a new one again.
- Leaving a picked chat's group with its panel closed: the list goes away in the middle of looking through chats.
- Opening a new window with the sidebar as the current window has it: it takes away a way to get the sidebar back.

**Limits.** That a panel is waiting for room is not saved, so a narrow window relaunched with its sidebar hidden shows the panel if the group's is open.
