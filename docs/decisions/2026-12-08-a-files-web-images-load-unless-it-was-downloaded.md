# A file's web images load unless it was downloaded

Date: 2026-12-08

## Context

Since 16c3f6885 a Markdown file, a notebook and a web-search card drew embedded images and their own folder's pictures and nothing that named a host. An `<img>` naming a host is fetched the moment the file renders, with no click: it discloses the reader's IP, works as a read receipt, and over a loopback or LAN host reaches services only this computer can.

That is right for a file someone sent, and too strict for the person's own notes. Obsidian, Typora and VS Code all load https images in Markdown, and a note with a screenshot linked from the web drew as a row of chips. The app already tells the two apart for HTML pages: the download mark (`isFromInternet` in `electron-main/lib/download-mark.ts`: the macOS quarantine attribute, a Windows `Zone.Identifier` of 3 or more, on Linux a file under Downloads).

## Options weighed

- **Keep embedded-only for every file.** Safe, and every note with a web image reads broken.
- **Load https images everywhere, in the renderer.** Widens the renderer's `img-src` to `https:` for every surface, a downloaded file included, and lets a file reach this computer's network.
- **Load them for files without the download mark, fetched by main.** The renderer's `img-src` stays as narrow as it was, and main can refuse what the renderer cannot see: where a host name resolves to.

## Decision

The third.

- **Gated by the mark.** `fileImageKinds` in `client/lib/image-policy.ts` is the one answer for every surface that draws a file on this computer: the Markdown editor (Markdown images and raw HTML `<img>`), the static `.md` preview (both again), a notebook's Markdown cells and its HTML outputs. A file without the mark takes https images; a marked one, or one whose mark is not known yet, keeps the old answer. The renderer asks main for the mark once per open file (`files.downloadMark`), and main reads it again itself before fetching, so the renderer never asserts it.
- **Fetched by main.** The renderer draws a web image from the file's own channel URL, `instrument://computer-<token>/<file>?remote-image=<url>` (`electron-main/lib/computer-files.ts`, `remote-images.ts`), behind the per-launch token. Main sends no cookies, no referrer and a generic user agent, follows redirects itself (at most five), and takes only an `image/*` answer of at most 20 MB within 15 s. What it fetched is kept in memory for the launch, up to 64 MB.
- **Private addresses refused.** Each hop's host is resolved and refused when any address it stands for is loopback, private (RFC 1918, IPv6 unique local), link-local, CGNAT, unspecified, multicast or reserved, an IPv4-mapped IPv6 address judged as the IPv4 address it is (`private-address.ts`). The connection is made to the address that was checked, with the host name sent for TLS, so a name that resolves elsewhere a moment later reaches nothing new.
- **https only.** Plain http stays refused in every file: on an untrusted network it is readable and rewritable in transit, and an `http:` image in a note today is rare.

A refused web image stands as the chip it was, now in the editor too (it drew nothing there), with a reason in its tooltip: a downloaded file's, or a site that isn't secure.

## Left as they were

- **Web-search cards.** Their Markdown is scraped from pages, so it is someone else's by definition and has no file or mark to judge.
- **Chat Markdown, the agent's and the person's.** Still the GitHub allow-list. An agent steered by what it read can put data in an image URL, and a reply draws the moment it arrives.
- **Word, PowerPoint and Excel viewers.** Outside this decision, and unchanged.

## Consequences

- Opening one's own note discloses the reader's IP to the image's host, as it does in every other Markdown app.
- A clone, an unzipped folder, a file copied off a USB drive and a file a program saved without marking it are unmarked, and load their images. On Linux every file outside Downloads is.
- A file the agent writes is unmarked too, so a Markdown file an agent steered by what it read wrote can name a host that learns when the person opens it. The agent's own shell reaches the network directly, so this adds no reach it did not have, only a moment chosen by the person rather than the agent.
- Main's fetch uses Node's own https and so does not go through a system proxy.
