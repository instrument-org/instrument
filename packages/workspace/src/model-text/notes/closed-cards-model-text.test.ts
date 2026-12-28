import { expect, it } from "vitest";

import { closedCardsModelNote } from "./closed-cards-model-text";

// The exact text the agent reads, kept so review shows a change to it.
it("names each closed card and what puts it up again", () => {
  expect(
    closedCardsModelNote({
      cards: [
        { for: "page", target: "tab_a1", title: "Sign in to Shopify" },
        { for: "page", target: "tab_b2" },
        { for: "files", target: "the receipts" },
        { for: "folder", target: "/work/Taxes" },
        { for: "app", target: "Photos" },
        { for: "location", target: "location" },
      ],
    }),
  ).toMatchInlineSnapshot(`
    "
    <instrument-system-note>
    The user sent this instead of answering your card, which took the card down, so they have no button to press now:
    - "Sign in to Shopify", on tab tab_a1. \`instrument window wait tab_a1\` puts it up again.
    - The one on tab tab_b2. \`instrument window wait tab_b2\` puts it up again.
    - The one asking them to choose the receipts. pick_files puts it up again.
    - The one asking for /work/Taxes. Running what needed it asks again.
    - The one asking to use Photos. Running what needed it asks again.
    - The one asking for their approximate location. Running what needed it asks again.
    Answer their message. Then, if the work still needs them there, put the card up again before your turn ends, rather than pointing them to the one that is gone. If they settled it or moved on, leave it down.
    </instrument-system-note>"
  `);
});
