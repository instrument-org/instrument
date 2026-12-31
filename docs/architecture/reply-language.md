# Reply language

How an agent's words become what a person reads in a chat: plain Markdown, laid out by the app for the chat's width, plus a few named blocks for what Markdown can't show. The agent says what something is; the app decides how it looks at the width it has.

## What the agent writes

Taught in the reply span of the system prompt ([system-prompt.ts](../../packages/workspace/src/model-text/system-prompt.ts)). A block is a fenced code block named for its kind, settings first as `key: value` lines, then its content:

| Block | For | Content |
| --- | --- | --- |
| `options` | Two to six things the person is choosing between | A table, first column the option; `pick:` names the recommended one |
| `decide` | Five or more things the person has the say on one by one | `title` and `button`, then a task list, ticked where the agent suggests it |
| `chart` | Four or more numbers over time, or the parts of a total | A table, first column the labels; `type`, `unit`, `highlight` |
| `numbers` | The one to four figures the person came for | `Label: figure (note)` per line |
| `palette` | Two or more colors the person will reuse | `Name: color (note)` per line, or `Name: text on background` for a pair |
| `timeline` | Three or more dated things in order | `date: what happened` per line; `# Day` heads a group |
| `files` | Every file the agent made or changed | One path per line |
| `message` | Words the person will send or paste, and any text the agent edits | Front matter, then the body |

A color written in a code span in any CSS notation (`#2563EB`, `oklch(0.62 0.19 259)`) gets a swatch, in chat messages and Markdown files alike, with no block around it. A code span that is a shortcut and nothing else (`Cmd+Shift+4`, `⇧⌘T`, `Esc`) is drawn as keys with the app's own `ShortcutKeys`, in this system's spelling, a Mac's ⌘ reading as Ctrl elsewhere ([parse-shortcut.ts](../../apps/studio/src/client/components/reply-blocks/parse-shortcut.ts)). A numbers figure written as part of a whole in the same currency or unit (`$4,200 of $10,000`, `412 GB of 1 TB`) gets a bar under it. A task list's boxes in a chat's reply are the person's to tick, kept in the chat's records across devices and told to the agent with their next message ([chat-records.md](chat-records.md)); anywhere else they stay the author's marks.

A `decide` list's boxes, and the note the person can write on each line, are kept the same way, so it can wait for days. An item the agent wrote without a box among the boxed ones is a line too, unticked. Its button sends the person's message, which says in words what they ticked, what they left and any note they wrote on a line, and carries a `data-listAnswer` part naming the list, by its reply's part and its title, which fixes the list as they answered it ([decide-block.tsx](../../apps/studio/src/client/components/reply-blocks/decide-block.tsx)). The transcript shows that message as a chip with the button's words, the list's title and a count, which goes to the list ([list-answer-chip.tsx](../../apps/studio/src/client/components/list-answer-chip.tsx)), and copying it copies all of it. A message typed in the chat instead leaves the list open, and tells the agent the ticks and notes changed since it was last told.

Everything else is Markdown: tables, lists, math as `$…$` and `$$…$$`, a `mermaid` fence for a flow, a GitHub alert (`> [!WARNING]`) for a caveat that must not be missed, and a quote whose last line links to where its words came from.

Block names live in [constants.ts](../../packages/workspace/src/constants.ts) (`AGENT_*_LANGUAGE`) and [names.ts](../../apps/studio/src/client/components/reply-blocks/names.ts), which also reads the aliases models reach for (`compare`, `figures`).

## Reading what was meant

Models slip, so the renderer reads leniently and never shows a slip as broken markup ([`reply-blocks/`](../../apps/studio/src/client/components/reply-blocks/)):

- `normalizeReplyBlocks` reads `:::name` directives and `<name>` tags as the same fences, in chat messages only, so a `.md` file opened in the app shows as written. In a finished reply, a block whose closer was left out ends at its first blank line.
- `normalizeMathDelimiters` reads `\(…\)`, `\[…\]` and single-dollar math by Pandoc's rule, in chat messages only, and never inside code.
- `parseNumbers` finds the figure in a value written as a phrase: `about $19,900 a month ($14,700 to $27,500)` is the figure `~$19,900` with "a month ($14,700 to $27,500)" as its note. A value with no figure in it ("about a third", a bank's name) is words.
- A block that does not parse falls back to the code block it is.
- A color is read by the browser's own CSS parser ([read-color.ts](../../apps/studio/src/client/lib/read-color.ts)), so any notation Chromium draws works. A CSS name (`red`) gets no swatch, being as often a word or a variable, and neither does a palette line whose colors don't read, which is drawn as the Markdown it is.

## Laying out for the width

Decided while the Markdown is parsed and switched by CSS container queries on the transcript's width, with no measuring in script:

- **Tables** (`table-shape.ts`, `rehype-table-shape.ts`): one that fits stays a table; one that doesn't stacks into records when it has six rows or fewer (a total row aside), and otherwise scrolls with its first column held. Short cells never wrap. A total row (Total, Sum, a bare All) reads as one line. A two-column table of amounts written with a unit gets a bar beside each amount. A table still arriving is drawn plain until its block closes, so it doesn't jump while it streams.
- **Chips and code** (`rehype-unbroken-inline.ts`): labels up to `UNBROKEN_LABEL_MAX` characters never break across lines.
- **Numbers** are two kinds of text: the figure, and small muted words for its label and its note. They take as many columns as they have figures: three stack until a row fits them and four pair up two by two. A block with a value that is words is drawn whole as rows, a label beside each value at the text's size, so one block never mixes large figures and sentences.
- **Charts** turn their bars sideways when narrow. **Options** become records at a phone's width.
- **Diagrams** draw with [pele](https://github.com/obsidianmd/pele) ([mermaid.ts](../../apps/studio/src/client/lib/mermaid.ts)), which turns a left-to-right flowchart too wide for any chat column vertical (`directionBreakpoint`) rather than shrinking its labels.

## Copying it out

A selection in the transcript and the Copy button under a reply both write HTML with no styles beside the plain text, so a paste takes the receiving app's colors ([clean-html.ts](../../apps/studio/src/client/lib/clean-html.ts)). A selection is read off the page. The Copy button's HTML is made from the reply's Markdown ([reply-html.tsx](../../apps/studio/src/client/components/reply-html.tsx)), where every block says what it copies as: a chart is its table, a message its words, a files block the files' names. Only web, mail and phone links keep their address, so nothing names a place on this computer or in the app. The plain text is Chromium's own for a selection, and the Markdown for the button.

## Colors

A swatch opens a card with the color large and its value as hex, RGB, HSL and OKLCH, each copied by a click; the conversions and the contrast math are in [css-color.ts](../../apps/studio/src/client/lib/css-color.ts). A palette's pairs show the WCAG 2 ratio the app works out, floored to two decimals so no pair shows as passing a threshold it misses, and its grade: AAA, AA, AA Large (3:1 to 4.5:1, enough only for large text) or Fails. The agent is told to leave the ratio to the app, since models' contrast arithmetic is unreliable.

## Links in a message

A message card draws a Markdown link to a web page as a link ([message-links.ts](../../packages/workspace/src/lib/message-links.ts)); the rest of its body is plain text. Copy writes HTML whose links stay links beside plain text with each address written out, `the menu (https://…)`. A prompt copies as the Markdown it is. A text, or a message for an app that can't put a link behind a word (X, LinkedIn, WhatsApp), is read by `parseMessage` with its addresses written out, so the card, Copy and the send all have the same words. Edit shows the body as written.

## The fields of a message card

A card shows its front matter as the agent wrote it, and looks nothing up but a logo: the workspace's or the directory's app that `via`, or the agent's own name for the message, names (`appNamed` in [apps-by-slug.ts](../../apps/studio/src/client/components/window/apps-by-slug.ts)). An email's From, To, Cc, Bcc and Subject each have a row; anything else has one line saying who it is for, the app and the account.

`from` is the person's account a message goes from. Several under it as `- ` lines are a menu of exactly those, the first standing until the person picks another, which is kept as an edit of the card and goes with the press as one plain `from`. An edit or a press from a build that read no `from` has none, and is read as the account the agent wrote (`withAccount` in [message-card-states.ts](../../packages/workspace/src/lib/message-card-states.ts), `withWords` on the card), never as one taken away.

## Edits on a message

An agent editing text writes only the new version in a `message` block. The card finds what it replaced ([message-edits.ts](../../apps/studio/src/client/components/reply-blocks/message-edits.ts)): the message blocks of earlier replies in the chat of the same kind, to the same recipient and sent the same way, from `MessageEditSourcesContext`, newest first, so a second pass compares with the draft before it. What the person sent is never compared: telling the text they gave from what they asked for around it would mean parsing their prose, so the first version of text they pasted shows no changes. An earlier message counts when enough of the new words match it in order and some sit in runs of three or more shared words. Once the block is closed, the card gets Original · Revised. Revised is the clean text, its new words tinted until Hide Changes is picked from its ⋯, each telling what it replaced while pointed at; Original copies the original.

## Checking it

- Parsers and layout rules have unit tests beside them in `reply-blocks/`.
- How the prompt's teaching lands with models is an eval question: run the reply cases on Claude Haiku 5.5, the floor, and a stronger model (`workspace-evals` skill). Haiku uses fewer blocks than stronger models do, which is why the renderer makes plain Markdown read well by itself.
