import type { Reporter, TestModule } from "vitest/node";

/**
 * Names each test that passed only on a retry, with what failed in the
 * attempts before, and fails the run when there is one. Vitest has no option
 * for that: a retry that passes is a pass, and the log says only `retry x1`.
 *
 * The retries stay, so a steady failure still reads as three failed attempts
 * and a flake as failures and then a pass, and each failed attempt still
 * records its trace.
 */
export class FlakyReporter implements Reporter {
  constructor(private readonly options: { failRun: boolean }) {}

  onTestRunEnd(testModules: readonly TestModule[]) {
    const flaky = testModules.flatMap((testModule) =>
      [...testModule.children.allTests()].filter(
        (testCase) => testCase.diagnostic()?.flaky,
      ),
    );
    if (flaky.length === 0) {
      return;
    }
    const lines = flaky.flatMap((testCase) => {
      const retries = testCase.diagnostic()?.retryCount ?? 0;
      const errors = testCase.result().errors ?? [];
      return [
        `  ${testCase.module.relativeModuleId} > ${testCase.fullName} (passed on attempt ${(retries + 1).toString()})`,
        ...errors.map((error) => `    ${describeError(error)}`),
      ];
    });
    console.error(
      [
        "",
        `${flaky.length.toString()} test${flaky.length === 1 ? "" : "s"} passed only on a retry:`,
        ...lines,
        "",
      ].join("\n"),
    );
    if (this.options.failRun) {
      process.exitCode = 1;
    }
  }
}

/** An error's message and the first line of the stack in the app's own source. */
function describeError(error: { message: string; stack?: string }) {
  const message = error.message.split("\n").slice(0, 12).join("\n      ");
  const where = error.stack
    ?.split("\n")
    .find((line) => line.includes("/src/"))
    ?.trim()
    .replace(/https?:\/\/[^/]+/, "")
    .replace(/\?[^:)]*/, "");
  return where ? `${message}\n      ${where}` : message;
}
