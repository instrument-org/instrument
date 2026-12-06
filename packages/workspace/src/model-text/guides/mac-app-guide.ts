import { APP_NAME } from "@instrument-org/shared";

import { type MacAppDefinition } from "../../lib/mac-apps/tool";
import { APP_COMMAND } from "../commands/app-command";
import { ABOVE_REPLY_BOX } from "../../lib/screen-words";

/**
 * A Mac app's guide, from its tools' own descriptions: what it is for, how a
 * tool is called, each tool with the arguments it takes (`?` for one that
 * may be left out), and what exit code 2 means.
 */
export function macAppGuide(app: MacAppDefinition, slug: string): string {
  const tools = app.tools.map((tool) => {
    const args = tool.args.map(({ name, optional }) =>
      optional ? `${name}?` : name,
    );
    return `- ${tool.name}(${args.join(", ")}): ${tool.description}`;
  });
  return [
    app.about,
    `\`${APP_COMMAND.name} call ${slug} <tool> '<json>'\` runs a tool, and \`${APP_COMMAND.name} tool ${slug} <tool>\` shows the JSON it takes.`,
    tools.join("\n"),
    `An item's \`link\`, when it has one, opens it in ${app.name}; when the person would want to open the item, put the link in a Markdown link in your reply.`,
    `The first time a chat uses ${app.name}, macOS may ask the person. Exit code 2 means macOS keeps ${APP_NAME} out of ${app.name}: the person now sees a card ${ABOVE_REPLY_BOX} that lets them change it, and their answer wakes you, so stop there and say what you're waiting for.`,
  ].join("\n\n");
}
