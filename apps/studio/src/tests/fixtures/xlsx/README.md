# Workbook fixtures

Workbooks for the spreadsheet save tests (`xlsx-save.test.ts`).

- Every `.xlsx` and `.xlsm` file but two comes unchanged from Apache POI's test data (`test-data/spreadsheet/` in apache/poi), under the Apache License 2.0. They were saved by Excel, so they carry the parts the engine's rebuild drops: pivot tables, a macro project, external links, customXml, threaded comments, printer settings, headers and footers, shared formulas and a calculation chain.
- `SparklineThemes.xlsx` is ClosedXML's `ClosedXML.Tests/Resource/Other/Sparklines/SparklineThemes/inputfile.xlsx`, under the MIT License (Copyright (c) ClosedXML), for its x14 sparklines.
- `openpyxl-budget.xlsx` is what `make-openpyxl-budget.py` writes (`uv run --with openpyxl python make-openpyxl-budget.py openpyxl-budget.xlsx`): a workbook as the agent makes one, with a chart, a table, conditional formats, a validation list, frozen panes and a defined name, and the absolute relationship targets openpyxl writes.
