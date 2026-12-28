import {
  type CallToolResult,
  ContentBlockSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { isEqual, isPlainObject } from "radashi";
import { z } from "zod";

import { APP_COMMAND } from "../../../model-text/commands/app-command";

/**
 * A tool's answer as the server sent it, whatever is in it. The SDK's own
 * schema fails the whole answer over one item it does not know, by which time
 * the tool has run: a send reported as failed is sent again.
 */
export const ToolAnswerSchema = z.looseObject({
  _meta: z.unknown().optional(),
  content: z.array(z.unknown()).optional().catch(undefined),
  isError: z.boolean().optional().catch(undefined),
  structuredContent: z.unknown().optional(),
});

/** A picture, a sound or a document in an answer. */
export interface AnswerFile {
  bytes: Uint8Array;
  mimeType?: string;
  uri?: string;
}

type AnswerPart = { file: AnswerFile } | { words: string };

/** Each item of an answer as words for the agent, or as the file it is. */
export function answerParts(
  content: readonly unknown[],
  { slug }: { slug: string },
): AnswerPart[] {
  return content.map((item) => {
    const known = ContentBlockSchema.safeParse(item);
    return known.success
      ? partOf(known.data, slug)
      : (dataUrlFile(item) ?? { words: JSON.stringify(item, null, 2) });
  });
}

function partOf(
  item: CallToolResult["content"][number],
  slug: string,
): AnswerPart {
  switch (item.type) {
    case "text": {
      return { words: item.text };
    }
    case "resource": {
      const { resource } = item;
      return "text" in resource
        ? { words: resource.text }
        : {
            file: {
              bytes: Buffer.from(resource.blob, "base64"),
              mimeType: resource.mimeType,
              uri: resource.uri,
            },
          };
    }
    case "resource_link": {
      const about = [
        ...(item.description ? [item.description] : []),
        ...(item.mimeType ? [item.mimeType] : []),
      ].join(", ");
      // An address of the server's own opens only through the server.
      const read = /^https?:/i.test(item.uri)
        ? ""
        : `, read with \`${APP_COMMAND.name} read ${slug} '${item.uri}'\``;
      return {
        words: `${item.title ?? item.name}: ${item.uri}${about && ` (${about})`}${read}`,
      };
    }
    case "audio":
    case "image": {
      return {
        file: {
          bytes: Buffer.from(item.data, "base64"),
          mimeType: item.mimeType,
        },
      };
    }
  }
}

/** The file in an item whose `data` is a `data:` address, which the protocol does not allow and servers send. */
function dataUrlFile(item: unknown): { file: AnswerFile } | undefined {
  const data = isPlainObject(item) && "data" in item ? item.data : undefined;
  const parsed =
    typeof data === "string"
      ? /^data:([^;,]+)[^,]*;base64,(.+)$/s.exec(data)
      : null;
  return parsed
    ? {
        file: {
          bytes: Buffer.from(parsed[2] ?? "", "base64"),
          mimeType: parsed[1],
        },
      }
    : undefined;
}

/**
 * What an answer's words say that its structured result does not. A server is
 * to send the result as JSON in its words too, and that part is no news.
 */
export function wordsBesides(structured: object, words: string): string {
  const spelled = JSON.stringify(structured, null, 2);
  const rest = words.startsWith(spelled) ? words.slice(spelled.length) : words;
  try {
    return isEqual(JSON.parse(rest), structured) ? "" : rest.trim();
  } catch {
    return rest.trim();
  }
}
