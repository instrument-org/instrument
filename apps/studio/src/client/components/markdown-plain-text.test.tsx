import { renderWithProviders } from "@/tests/render";
import { stripMarkdown } from "@instrument-org/shared/strip-markdown";
import { expect, it, vi } from "vitest";

import { Markdown } from "./markdown";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
}));

/**
 * The words alone: a table's dots and the space between blocks are each side's
 * own, and a reply shows a bare address without its scheme.
 */
const wordsOf = (text: string) => text.replaceAll(/https:\/\/|[\s·]+/g, "");

// Text a reply formats and text shown plain (a chip, a notification, a chat
// row) come from the same Markdown, so what `stripMarkdown` leaves is held to
// the words the reply's own renderer draws. A kind of formatting added to
// `baseRemarkPlugins` gets a row here.
it.each([
  ["a heading", "## Packing list"],
  ["bold and italics", "**Bold**, *slanted*, _also_ and ***both***"],
  ["nested emphasis", "**bold with *slanted* inside**"],
  ["bold over a line break", "**two\nlines**"],
  ["bold ending on CJK punctuation", "**重要。**次に"],
  ["one tilde and two", "~5 min, ~~gone~~"],
  ["inline code", "Run `npm *.ts` and ``a ` b``"],
  [
    "a link",
    "[Oslo](https://example.com/Oslo_(city)) and [x](<https://example.com/a b>)",
  ],
  ["a titled link", '[Oslo](https://example.com "The city")'],
  ["a bare address", "https://example.com/a_b_c"],
  ["an address in brackets", "<https://example.com/a>"],
  ["nested bullets", "- one\n  - two\n    - three"],
  ["a task list", "- [x] done\n- [ ] not yet"],
  ["a quote", "> said\n> > twice"],
  ["an alert", "> [!NOTE]\n> Bring a coat"],
  ["a table", "| City | Cost |\n| :-- | --: |\n| Oslo | **5** |"],
  ["a rule", "above\n\n---\n\nbelow"],
  ["a line break tag", "one<br>two"],
  ["an escaped mark", String.raw`\*not slanted\* and \_this\_`],
  ["an entity", "salt &amp; pepper"],
  ["snake case and arithmetic", "file_name_here, 2 * 3 * 4"],
  ["code left bare", "run(*args, **kwargs) and rows[0][1]"],
])("reads %s as the words a reply draws", async (_what, markdown) => {
  const { container } = renderWithProviders(<Markdown markdown={markdown} />);
  await vi.waitFor(() => {
    expect(wordsOf(stripMarkdown(markdown))).toBe(
      wordsOf(container.textContent),
    );
  });
});
