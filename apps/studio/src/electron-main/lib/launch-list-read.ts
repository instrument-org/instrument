import ms from "ms";

/**
 * How long the launch's background work waits for a window's chat list: a
 * launch that puts up no window, or whose window still asks setup's
 * questions, reads none.
 */
const LIST_WAIT_MS = ms("5 seconds");

let noteRead: () => void = () => undefined;
const read = new Promise<void>((resolve) => {
  noteRead = resolve;
});

/** The first window has the chat list on screen. */
export function noteChatListRead(): void {
  noteRead();
}

/**
 * Settles once a window has first read the chat list, or after
 * `LIST_WAIT_MS` where none has: what copies or removes many files at
 * launch waits for it, since the list is read from the same disk through
 * the same few file threads.
 */
export function whenChatListRead(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, LIST_WAIT_MS);
    void read.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
