import { type CaptureContext } from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

import { servicesOverPort } from "../../../test/helpers/services-over-port";
import { DocumentChangedError } from "../../document-changed-error";

/** An error of a class no registry knows, with a field of its own. */
class QuotaError extends Error {
  readonly code = "QUOTA";

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "QuotaError";
  }
}

describe("what the host tells main about errors", () => {
  it("captures an error from the host in main with its class, own fields and cause chain", async () => {
    const captured: { context?: CaptureContext; error: unknown }[] = [];
    const { telemetry } = servicesOverPort({
      telemetry: {
        captureException: (error, context) => {
          captured.push({ context, error });
        },
      },
    });
    const thrown = new DocumentChangedError("https://tasky.example/b");
    thrown.cause = new QuotaError("over the day's quota", {
      cause: new TypeError("fetch failed"),
    });

    telemetry.captureException(thrown, {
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

  it("reports an error no one sees in main as it was thrown, with where it happened", async () => {
    const reported: unknown[][] = [];
    const { telemetry } = servicesOverPort({
      telemetry: {
        captureException: () => undefined,
        reportUnseenError: (...args) => {
          reported.push(args);
        },
      },
    });

    const shown = { body: "Check that reply.", title: "Claude missed part" };
    telemetry.reportUnseenError?.(
      new Error("History left out", { cause: new QuotaError("cut short") }),
      { context: { area: "ai-gateway", data: { given: 9, read: 7 } }, shown },
    );

    await expect.poll(() => reported.length).toBe(1);
    const [error, about] = reported[0] ?? [];
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      cause: { code: "QUOTA", message: "cut short" },
      message: "History left out",
    });
    expect(about).toEqual({
      context: { area: "ai-gateway", data: { given: 9, read: 7 } },
      shown,
    });
  });

  it("tells main of errors in the order the host said them", async () => {
    const told: string[] = [];
    const { telemetry } = servicesOverPort({
      telemetry: {
        captureException: (error) => {
          told.push(`captured ${(error as Error).message}`);
        },
        reportUnseenError: (error) => {
          told.push(`reported ${(error as Error).message}`);
        },
      },
    });

    telemetry.captureException(new Error("lost the turn"));
    await Promise.resolve();
    telemetry.reportUnseenError?.(new Error("left some out"), {});
    telemetry.captureException(new Error("lost it again"));

    await expect
      .poll(() => told)
      .toEqual([
        "captured lost the turn",
        "reported left some out",
        "captured lost it again",
      ]);
  });
});
