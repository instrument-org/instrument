import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

import { listArgs } from "./records";
import { MAIL_SCRIPTS, NOTES_SCRIPTS } from "./scripts";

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

/** The places a search picks from these subjects, and the phrases each has, by the real `osascript`. */
async function matchingPlaces(
  subjects: string[],
  phrases: string[],
  limit: number,
): Promise<string> {
  const script = `${MAIL_SCRIPTS.search
    .replace("on run argv", "on asShipped(argv)")
    .replace("end run", "end asShipped")}
on run argv
	set {theQueries, i} to my takeList(argv, 2)
	set {subjects, i} to my takeList(argv, i)
	set my theSubjects to subjects
	repeat with k from 1 to count of subjects
		set end of my theSenders to missing value
	end repeat
	set {places, matched} to my matchingPlaces(theQueries, (item 1 of argv) as integer)
	set out to {}
	repeat with i from 1 to count of places
		set end of out to ((item i of places) as text) & ":" & my joined(item i of matched, ",")
	end repeat
	return my joined(out, " ")
end run`;
  const { stdout } = await promisify(execFile)("/usr/bin/osascript", [
    "-e",
    script,
    "--",
    String(limit),
    ...listArgs(phrases),
    ...listArgs(subjects),
  ]);
  return stdout.trim();
}

describe.skipIf(process.platform !== "darwin")("Mail's search", () => {
  it("takes the first of each phrase up to the limit, past the ones another filled", async () => {
    expect(
      await matchingPlaces(
        ["Invoice 9", "INVOICE 8", "Lunch", "Invoice 7", "Invoice for lunch"],
        ["invoice", "lunch"],
        2,
      ),
    ).toMatchInlineSnapshot(`"1:1 2:1 3:2 5:1,2"`);
  });
});

/** A note's body as append writes it back, by the real `osascript`. */
async function bodyWrittenBack(body: string, text: string): Promise<string> {
  const script = `${NOTES_SCRIPTS.append
    .replace("on run argv", "on asShipped(argv)")
    .replace("end run", "end asShipped")}
on run argv
	return my wholeEntities(item 1 of argv, item 2 of argv)
end run`;
  const { stdout } = await promisify(execFile)("/usr/bin/osascript", [
    "-e",
    script,
    "--",
    body,
    text,
  ]);
  return stdout.trim();
}

describe.skipIf(process.platform !== "darwin")("Notes' append", () => {
  it("keeps a semicolon the note has after a quote, an ampersand or a bracket", async () => {
    expect(
      await bodyWrittenBack(
        "<div>&quothi&quot; then a &lt; b &amp; c</div>",
        '"hi"; then a <; b &; c',
      ),
    ).toBe("<div>&quot;hi&quot;; then a &lt;; b &amp;; c</div>");
  });

  it("leaves a body whose entities are whole as it is", async () => {
    const body = "<div>&quot;hi&quot;; then</div>";
    expect(await bodyWrittenBack(body, '"hi"; then')).toBe(body);
  });
});
