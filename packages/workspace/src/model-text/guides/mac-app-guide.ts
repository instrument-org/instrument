import { APP_NAME } from "@instrument-org/shared";

import { type MacAppDefinition } from "../../lib/mac-apps/tool";
import { APP_COMMAND } from "../commands/app-command";
import { ABOVE_REPLY_BOX } from "../../lib/screen-words";

const callLine = (slug: string) =>
  `\`${APP_COMMAND.name} call ${slug} <tool> '<json>'\` runs a tool`;

const closingLine = (app: MacAppDefinition) =>
  `The first time a chat uses ${app.name}, macOS may ask the person.`;

/**
 * A Mac app's guide, from its tools' own descriptions: what it is for, how a
 * tool is called, each tool with the arguments it takes (`?` for one that
 * may be left out), and, on a Mac, what exit code 2 means.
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
    `${callLine(slug)}, and \`${APP_COMMAND.name} tool ${slug} <tool>\` shows the JSON it takes.`,
    tools.join("\n"),
    ...(app.changesSettings
      ? []
      : [
          `An item's \`link\`, when it has one, opens it in ${app.name}; when the person would want to open the item, put the link in a Markdown link in your reply.`,
        ]),
    ...(app.platform === undefined
      ? [
          `${closingLine(app)} Exit code 2 means macOS keeps ${APP_NAME} out of ${app.name}: the person now sees a card ${ABOVE_REPLY_BOX} that lets them change it, and their answer wakes you, so stop there.`,
        ]
      : []),
  ].join("\n\n");
}

/**
 * A stored guide with the part `macAppGuide` wrote as this build writes it,
 * and what was added before or after it kept. The guide is stored when the
 * app is set up, so one from an earlier build says what the app could do
 * then. One without that part, which someone wrote over, is left alone.
 */
export function currentMacAppGuide(
  stored: string,
  app: MacAppDefinition,
  slug: string,
): string {
  const paragraphs = stored.split("\n\n");
  const call = paragraphs.findIndex((each) => each.startsWith(callLine(slug)));
  const closing = paragraphs.findIndex((each) =>
    each.startsWith(closingLine(app)),
  );
  // What the app is for is the paragraph ahead of how to call it.
  return call < 1 || closing < call
    ? stored
    : [
        ...paragraphs.slice(0, call - 1),
        macAppGuide(app, slug),
        ...paragraphs.slice(closing + 1),
      ].join("\n\n");
}
