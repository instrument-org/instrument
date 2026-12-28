import {
  pageStandingOf,
  READ_PAGE_STANDING,
} from "@instrument-org/shared/page-standing";
import { afterEach, expect, it } from "vitest";

afterEach(() => {
  document.body.replaceChildren();
});

it("reads a page's words and web components, and never what is typed", () => {
  document.body.innerHTML = `<h1>Sign in</h1><p hidden>Not on screen</p>
    <label>Email <input name="email"></label>
    <label>Password <input type="password"></label>
    <label><input type="checkbox" checked> Remember me</label>
    <textarea aria-label="Note"></textarea><login-help></login-help>`;
  const [email, password] = document.querySelectorAll("input");
  if (email && password) {
    email.value = "sam@example.com";
    password.value = "hunter22";
  }
  const note = document.querySelector("textarea");
  if (note) {
    note.value = "typed note";
  }
  const help = document.querySelector("login-help");
  if (help) {
    help.attachShadow({
      mode: "open",
    }).innerHTML = `<p>Enter the code we sent</p><input aria-label="Code">`;
  }

  // oxlint-disable-next-line no-eval -- the script is source text by design
  const raw: unknown = (0, eval)(READ_PAGE_STANDING);
  const words = pageStandingOf([{ origin: "", raw }])?.words ?? "";

  expect(words.slice(words.indexOf("Sign in"))).toMatchInlineSnapshot(`
    "Sign in
    Email  Password   Remember me
    Enter the code we sent
    [text field] Email: filled
    [password field] Password: filled
    [checkbox] Remember me: ticked
    [textarea field] Note: filled
    [text field] Code: empty"
  `);
});
