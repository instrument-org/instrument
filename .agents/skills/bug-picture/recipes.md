# Recipes

Setups and traps from earlier runs. `app` is the object a `studio-drive.mjs run` script gets. Add to this file when a run needed a setup or hit a trap that isn't here.

## Fixture state

The `documents` fixture (`fixtures/workspaces/documents/`) has one chat, `red-and-blue-squares`. Mark it unread with `await app.rpc("workspace.chats.unread", { id: "red-and-blue-squares" })`, and open it with `await goto("/chats/red-and-blue-squares")`.

A project: `workspace.projects.create` with `name`, and optionally `emoji`, `color` and `folders`. The fixture keeps projects between runs of one boot, and creating a name already in use returns that project, or is refused when folders are given, so create once per boot. For its menu, `await goto("/projects")`, then `await button("<project>").menu("Edit Project…")`, or `"Delete Project…"`.

The Unread filter is a token in the Chats search: `await goto("/chat-list")`, `await field("Search chats").click()`, then `await click("Unread")`.

Tabs, for "how many opened": `(await app.state()).tabs`.

## Traps

- A placeholder isn't text: use `field(name)`.
- Text split over several nodes doesn't match `app.click(text)` or a `textContent ===` on the first node. Filter and take the innermost: `[...document.querySelectorAll('*')].filter(e => e.textContent === "…").pop()`.
- `app.shot(name, { selector })` crops to an element; mark the element first with a `data-probe` attribute when it has no stable selector.
- Dictation needs a boot with `FAKE_MICROPHONE=true`, or the path of a WAV file for real words ([states-and-input.md](../studio-chrome-devtools/references/states-and-input.md)).
- A permission prompt, setup's folder step or a first launch needs a scenario (`--scenario`) or the macOS VM (`test-studio-on-mac`). Usually that's over budget: use the report's still.

## Mocking an after

Edit the DOM in an `eval`, then shoot. Swapping a line of copy:

```js
await app.eval(`(() => {
  const el = [...document.querySelectorAll('*')]
    .filter(e => e.textContent === "New chats here go into Notion.").pop();
  el.textContent = "New chats here go into this project.";
})()`);
await app.shot("B-after.png", { selector: "main" });
```

For a dialog variant, replace the description's `innerHTML` and the button's text, using the app's own classes (`text-sm`, `text-muted-foreground`, `border`) so the mock matches the theme.
