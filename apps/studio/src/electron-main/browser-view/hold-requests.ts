import {
  type CallbackResponse,
  type OnBeforeRequestListenerDetails,
} from "electron";

/**
 * An `onBeforeRequest` answer that keeps every request it lets through
 * waiting until `ready` settles, and passes them straight on after that. The
 * request is still judged as it arrives, while its frame is there to ask
 * about, and a refused one is refused at once.
 */
export function holdUntil(
  ready: Promise<unknown>,
  answer: (details: OnBeforeRequestListenerDetails) => CallbackResponse,
): (
  details: OnBeforeRequestListenerDetails,
) => CallbackResponse | Promise<CallbackResponse> {
  let isReady = false;
  const settled = ready.then(
    () => {
      isReady = true;
    },
    () => {
      isReady = true;
    },
  );
  return (details) => {
    const response = answer(details);
    return isReady || response.cancel ? response : settled.then(() => response);
  };
}
