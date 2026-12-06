import { describe, expect, it } from "vitest";

import { adminAskOpenModelNote } from "./admin-command-model-text";

describe("adminAskOpenModelNote", () => {
  it("names each card that is up", () => {
    expect(
      adminAskOpenModelNote({ commands: ["date", "systemsetup -gettimezone"] }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The card to run \`date\` as an administrator is still up. The card to run \`systemsetup -gettimezone\` as an administrator is still up. Answer the user's question; don't ask to run them again.
      </instrument-system-note>"
    `);
  });
});
