import { type CaptureContext } from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

import { configOverPort } from "../../../test/helpers/config-over-port";
import { StoreId } from "../../../schemas/store-id";
import { DocumentChangedError } from "../../document-changed-error";

/** An error of a class no registry knows, with a field of its own. */
class QuotaError extends Error {
  readonly code = "QUOTA";

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "QuotaError";
  }
}

describe("what the host tells main about errors and drafts", () => {
  it("captures an error from the host in main with its class, own fields and cause chain", async () => {
    const captured: { context?: CaptureContext; error: unknown }[] = [];
    const served = configOverPort({
      captureException: (error, context) => {
        captured.push({ context, error });
      },
    });
    const thrown = new DocumentChangedError("https://tasky.example/b");
    thrown.cause = new QuotaError("over the day's quota", {
      cause: new TypeError("fetch failed"),
    });

    served.captureException(thrown, {
      area: "chat",
      chatId: "chat-1",
      data: { reply: () => "a function no message carries", tries: 2 },
    });

    await expect.poll(() => captured.length).toBe(1);
    const [{ context, error } = { error: undefined }] = captured;
    expect(error).toBeInstanceOf(DocumentChangedError);
    expect(error).toMatchObject({
      documentUrl: "https://tasky.example/b",
      message: thrown.message,
      name: "DocumentChangedError",
      stack: thrown.stack,
    });
    const cause = (error as Error).cause;
    expect(cause).toMatchObject({
      code: "QUOTA",
      message: "over the day's quota",
      name: "QuotaError",
    });
    expect((cause as Error).cause).toMatchObject({
      message: "fetch failed",
      name: "TypeError",
    });
    expect(context).toEqual({
      area: "chat",
      chatId: "chat-1",
      data: { reply: "[Function: reply]", tries: 2 },
    });
  });

  it("tells main of drafts and errors in the order the host said them", async () => {
    const messageId = StoreId.newMessageId();
    const told: string[] = [];
    const served = configOverPort({
      captureException: (error) => {
        told.push(`captured ${(error as Error).message}`);
      },
      draftReleased: (draftId) => {
        told.push(`released ${draftId}`);
      },
      draftSent: ({ draftId, messageId: sentAs }) => {
        told.push(`sent ${draftId} as ${sentAs}`);
      },
      reportPlatformRefusal: ({ code }) => {
        told.push(`refused ${code}`);
      },
    });

    served.draftSent?.({
      carried: { files: ["notes.md"], folders: [] },
      draftId: "draft-1",
      messageId,
    });
    served.captureException(new Error("lost the turn"));
    await Promise.resolve();
    served.reportPlatformRefusal?.({
      at: 1,
      code: "no_plan",
      details: {},
      path: "/v1/chat",
      status: 402,
    });
    served.draftReleased?.("draft-2");

    await expect
      .poll(() => told)
      .toEqual([
        `sent draft-1 as ${messageId}`,
        "captured lost the turn",
        "refused no_plan",
        "released draft-2",
      ]);
  });
});
