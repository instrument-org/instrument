import typography from "@tailwindcss/typography";

/**
 * Tailwind's typography plugin without its `h2 + *` rules.
 *
 * A rule that ends in `+ *` after a bare tag has Chromium restyle everything
 * in the parent of any element inserted anywhere in the window, a menu's focus
 * guard at the top of the body included (`sibling-rules.browser.test.tsx`).
 * The ones after a heading go, since `prose-custom` spaces what follows a
 * heading itself, and the one after a rule names the blocks it is for.
 */
const AFTER_RULE =
  "hr + :is(p, ul, ol, dl, pre, table, blockquote, figure, aside, hr, details, img, picture, video, .not-prose, .markdown-table-row, [data-prose-block])";

type Rules = Record<string, unknown>;

// The plugin's own types leave out the config it returns.
const { config, handler } = typography() as unknown as {
  config: { theme: { typography: Record<string, { css: Rules | Rules[] }> } };
  handler: () => void;
};

const withoutBareSiblings = (rules: Rules): Rules =>
  Object.fromEntries(
    Object.entries(rules)
      .filter(([selector]) => !/^h\d \+ \*$/.test(selector))
      .map(([selector, rule]) => [
        selector === "hr + *" ? AFTER_RULE : selector,
        rule,
      ]),
  );

export default {
  config: {
    ...config,
    theme: {
      ...config.theme,
      typography: Object.fromEntries(
        Object.entries(config.theme.typography).map(([name, size]) => [
          name,
          { ...size, css: [size.css].flat().map(withoutBareSiblings) },
        ]),
      ),
    },
  },
  handler,
};
