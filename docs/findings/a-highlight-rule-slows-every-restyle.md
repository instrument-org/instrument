# A `::highlight()` rule slows every restyle in the window

**Status:** fixed for chats, Markdown and notebooks, which write their rules only while something is highlighted. Checked 2026-12-29.

Bringing a 300-turn chat up from Settings took 77 ms with one chat in the window and nothing found or quoted in it, and 65 ms once the chat stopped writing its highlight rules. The cost grows with what the window has in it: in a trial that kept chats in the document behind the one up, putting one element into the screen took 9 ms with one chat and 25 ms with eight, though nothing out of sight was laid out or drawn. Taking the hidden chats out of layout with `display: none`, containing the group with `contain: strict`, and dropping every size container or every `:has()` rule changed nothing. Taking them out of the document did.

## Why

The CSS custom highlight registry belongs to the document, and `::highlight()` takes a name rather than a class, so each chat wrote a `<style>` with three rules of its own names: find's matches, find's current match, and quoted words. It wrote them whether or not anything was found or quoted. With eight chats that was 24 rules. Dropping them took the same insertion from 24 ms to 5.

Such a rule names no element, so Chromium has to check it against each one it restyles, and the time grew with both the rules and what was in the document. Why hidden contents are included is not known: Electron ships without symbols, so a native sample says nothing.

## What it does

`ChatFind`, `QuoteSelection` and `useFindHighlights` give their rules to the page only while they have ranges to paint. `chat-find.browser.test.tsx` checks that find adds none with nothing found. `::selection` rules cost some of the same (5 ms to 3 without them) and are left as they are.
