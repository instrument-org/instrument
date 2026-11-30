# The app stays on Radix

Date: 2026-11-30

Closes phases 2 and 3 of [the Radix and Base UI plan](../plans/radix-upgrade-and-base-ui-migration.md), which holds the evidence this rests on.

## Context

Studio's primitives are Radix, behind 53 wrappers in `components/ui/`. Radix has one maintainer, who merges in bursts with gaps of one to three months, and a growing queue nobody answers. Base UI, from the people who built Radix, has ten or more people merging, and shadcn made it the default for new projects. The question was whether to move, to it or to anything else.

A look at the whole field found each other option short for this app: UI SDK is a beta a few weeks old, Ark UI has no copy-in wrappers, React Aria misplaces popups under CSS zoom and always traps focus in a modal, Ariakit and Headless UI lack components, and Chromium's own popover and anchoring have no menus. That left Base UI, and one open question about it: whether the app's zoom arrangement carries over. A spike answered it. Six kinds of overlay, built once on each library, land in the same place at 80% to 200% zoom once each Base UI Positioner is `positionMethod="fixed"`, and focus behaves the same in a dialog, in layers nested inside it, and on each side of a split. The same held on a build of Base UI's unreleased main branch.

So nothing technical rules Base UI out. What is left is what moving would buy.

## Decision

Stay on Radix, kept current. Do not migrate, and do not add Base UI beside it.

Moving would change nothing a person using the app can see:

- **No bug of ours goes away.** The overlay problems worked on here are Electron's (window drag areas, a press inside a web page, focus between windows) and need the same fixes on either library. The zoom arrangement, the press sent for a page and the drag-area rule all carry over as they are, and the last two would need rewiring to Base UI's attributes.
- **No performance gain is shown.** None was measured, overlays are not a known hot path, and the published sizes put Base UI above Radix, with both shipping together for as long as a migration runs.
- **Two differences were measured in Base UI's favor, both small:** a context menu that closes leaves the keyboard in the page where Radix drops it to `body`, and a popup sits under its trigger's region in the accessibility tree.

What moving would buy is cover against Radix's one maintainer, and components Radix will never have (combobox, autocomplete, a filterable select, number field, drawer). The first has a cheaper answer: a Radix bug that bites and is not fixed upstream gets a patch here, as other dependencies already carry. The second matters only when one of those components is wanted.

Against that, a migration rewrites 53 wrappers and about 160 state selectors, changes defaults a person would feel (Tab leaving a popover, Escape in a submenu, what a modal menu covers), and risks a wide class of regressions that nothing typechecks. Published migrations of this size each found broken behavior only by using the app.

cmdk was removed on its own merits: it was dormant, and its three pickers run on a listbox of the app's own.

## What would reopen this

- A Radix bug the app hits that cannot be fixed in a wrapper or a patch.
- Wanting a component Radix lacks. Then that one surface is built on Base UI, with what the spike learned, and the rest stays.
- Radix going quiet well past its longest gap, or saying it is done.

[The follow-up](../follow-ups/radix-and-base-ui-watch.md) holds the signals and the date to look.

## Alternatives

**Migrate to Base UI now.** The spike says it would work. It costs weeks and buys nothing visible, on popup code Base UI was rewriting at the time.

**Adopt Base UI for new surfaces only.** The plan's phase 2. It makes a second primitive library the app's to keep in step, with its own attributes for the window's overlay rules, before any surface needs it. It stays the way in when one does.

**Take Radix's unreleased release candidates.** They carry fixes the released line lacks, and matched it on every probe. They are prereleases pinned by hand, and no bug of ours is known to need them.

**Another library.** Each has a blocker above. Ark UI is the one worth a spike if Base UI ever fails here.
