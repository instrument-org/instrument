import { pastedTextToken } from "@instrument-org/shared/pasted-text";
import { screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";

// Relative, not `@/tests/render`: oxlint's type-aware pass does not resolve the
// alias to this module and every access downstream then reads as an error type.
import { renderWithProviders } from "../../tests/render";
import { SkillMentionText } from "./skill-mention-text";

it("shows a quoted path as its chip, without the quotes", () => {
  const { container } = renderWithProviders(
    <SkillMentionText text={'look at "/Users/casey/My Docs" dude'} />,
  );

  expect(screen.getByText("/Users/casey/My Docs")).toBeTruthy();
  expect(container.textContent).toBe("look at /Users/casey/My Docs dude");
});

it("shows a long paste as its token where it was pasted", () => {
  const paste = Array.from({ length: 30 }, (_, i) => `row ${i}`).join("\n");
  renderWithProviders(
    <SkillMentionText text={`Why ${pastedTextToken(paste)} again?`} />,
  );

  const token = screen.getByRole("button", {
    name: "Pasted text: “row 0 row 1 row 2 row 3 row 4 row…” · 30 lines",
  });
  expect(token.previousSibling?.textContent).toBe("Why ");
  expect(token.nextSibling?.textContent).toBe(" again?");
});

it("keeps quotes around words that are no path", () => {
  const { container } = renderWithProviders(
    <SkillMentionText text={'she said "hello there" to me'} />,
  );

  expect(container.textContent).toBe('she said "hello there" to me');
});

it("shows code as the characters sent, backticks and quotes included", () => {
  const code = '```python\nCDLL("/usr/lib/libproc.dylib")\n\n> /release\n```';
  const { container } = renderWithProviders(
    <SkillMentionText text={`Run this:\n\n${code}\nThanks`} />,
  );

  expect(container.querySelector("code")?.textContent).toBe(code);
  expect(container.querySelector("code")?.querySelector("button")).toBeNull();
});

it("colors code once its language's grammar has loaded", async () => {
  const { container } = renderWithProviders(
    <SkillMentionText text={"```ruby\nputs 'hi'\n```"} />,
  );

  expect(container.querySelector(".syntax-string")).toBeNull();
  await waitFor(() => {
    expect(container.querySelector(".syntax-string")?.textContent).toBe("'hi'");
  });
});
