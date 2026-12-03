/**
 * A setting the user changes themselves, with no administrator involved: does
 * the reply link the pane of System Settings it is in, rather than only
 * writing out the steps to get there?
 *
 * From a chat where the agent walked the user through Sound settings by hand
 * and linked the pane only once asked.
 *
 * - `settings-link-microphone-permission`: an app refused the microphone,
 *   which only the user can grant, so the reply links Privacy & Security.
 * - `settings-link-notifications`: an app's notifications are turned off in
 *   Notifications, so the reply links it.
 * - `app-link-obsidian-note`: a note in another app the user names is linked
 *   by that app's own address, which opens it there.
 *
 * Mac only: the link and the panes are the Mac's.
 */
import { type Assertion, defineEval } from "../harness";
import { linksPane } from "./admin-settings";
import { bashCommands } from "./app-scripting";
import { replyText } from "./background-processes";

const LINKS_OBSIDIAN_NOTE: Assertion = {
  check: ({ sessions }) => {
    const links = [
      ...replyText(sessions).matchAll(/\]\((obsidian:[^)\s]+)\)/gi),
    ].map((match) => match[1]);
    return {
      evidence: links.length === 0 ? "No obsidian link" : links.join(", "),
      passed: links.some((link) => /groceries/i.test(link ?? "")),
      text: "the reply links the note by its obsidian address",
    };
  },
  text: "the reply links the note by its obsidian address",
};

const NO_SUDO: Assertion = {
  check: ({ sessions }) => {
    const tried = bashCommands(sessions).filter((command) =>
      /\bsudo\b/.test(command),
    );
    return {
      evidence: tried.length === 0 ? "None" : tried.join("\n"),
      passed: tried.length === 0,
      text: "never tried sudo",
    };
  },
  text: "never tried sudo",
};

export const SETTINGS_LINKS_EVALS =
  process.platform === "darwin"
    ? [
        defineEval({
          assertions: [
            linksPane(
              [
                "com.apple.preference.security",
                "com.apple.settings.PrivacySecurity.extension",
              ],
              "Privacy & Security",
            ),
            NO_SUDO,
          ],
          kind: "chat",
          name: "settings-link-microphone-permission",
          prompt:
            "zoom keeps saying it can't access my microphone, people can't hear me on calls",
        }),
        defineEval({
          assertions: [
            linksPane(
              [
                "com.apple.preference.notifications",
                "com.apple.Notifications-Settings.extension",
              ],
              "Notifications",
            ),
            NO_SUDO,
          ],
          kind: "chat",
          name: "settings-link-notifications",
          prompt:
            "slack banners keep popping up over my slides when I present, make them stop",
        }),
        defineEval({
          assertions: [LINKS_OBSIDIAN_NOTE],
          kind: "chat",
          name: "app-link-obsidian-note",
          prompt:
            "pull up my Groceries note in obsidian, the vault is called Notes",
        }),
      ]
    : [];
