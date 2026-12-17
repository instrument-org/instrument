/**
 * Makes `process.platform` answer `platform`, for code that reads the
 * directory as a platform reaches it, and answers with what puts the real
 * one back: `onTestFinished(stubPlatform("darwin"))` in a test, or
 * `afterAll(stubPlatform("darwin"))` above what a file reads as it loads.
 */
export function stubPlatform(platform: NodeJS.Platform): () => void {
  const real = process.platform;
  Object.defineProperty(process, "platform", { value: platform });
  return () => {
    Object.defineProperty(process, "platform", { value: real });
  };
}
