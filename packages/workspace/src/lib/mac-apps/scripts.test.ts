import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

import { MAIL_SCRIPTS } from "./scripts";

/**
 * The places Mail's list picks from these messages, each a minute it came
 * and whether it is read, by the real `osascript`. The script's own run
 * handler is set aside, so nothing is asked of Mail.
 */
async function newestPlaces(
  messages: { minute: number; read: boolean }[],
  limit: number,
  unreadOnly: boolean,
): Promise<string> {
  const script = `${MAIL_SCRIPTS.list
    .replace("on run argv", "on asShipped(argv)")
    .replace("end run", "end asShipped")}
on run argv
	set firstDate to current date
	repeat with i from 3 to count of argv by 2
		set end of my theDates to firstDate + ((item i of argv) as integer) * minutes
		set end of my theReads to (item (i + 1) of argv) is "true"
	end repeat
	return my joined(my newestPlaces((item 1 of argv) as integer, (item 2 of argv) is "true"), ",")
end run`;
  const { stdout } = await promisify(execFile)("/usr/bin/osascript", [
    "-e",
    script,
    "--",
    String(limit),
    String(unreadOnly),
    ...messages.flatMap(({ minute, read }) => [String(minute), String(read)]),
  ]);
  return stdout.trim();
}

describe.skipIf(process.platform !== "darwin")("Mail's list", () => {
  // Mail gives its inbox one account after another, each newest first.
  const inbox = [
    { minute: 50, read: true },
    { minute: 20, read: false },
    { minute: 10, read: false },
    { minute: 60, read: true },
    { minute: 40, read: true },
    { minute: 30, read: false },
  ];

  it("takes the newest across the accounts in an inbox", async () => {
    expect(await newestPlaces(inbox, 4, false)).toMatchInlineSnapshot(
      `"4,1,5,6"`,
    );
  });

  it("takes the newest unread, and no more than there are", async () => {
    expect(await newestPlaces(inbox, 9, true)).toMatchInlineSnapshot(`"6,2,3"`);
  });
});
