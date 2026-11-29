# Decision eval corpus

Labeled cases for `pnpm eval:decision`.

- `apps.json`: app directory searches by slug, against the catalog the product ships.
- `settings.json`: the rows settings search reads, and searches with the entry ids each should find.
- `emoji.json`: a project and the emoji that fit it; a hit is any of them among the eight shown.

Labels were made by hand by reading every candidate. When a model offers something unlabeled that a person would also accept, add it to `ok` rather than tuning around it.
