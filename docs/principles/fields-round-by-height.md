# A field's corner follows its height

A text field, a select, and a button drawn to look like one (`input-select`) round at 12px at the default 36px height, 8px at 32px, and 6px at 28px or less. At 36px the softer corner is what marks a field in a dialog or a settings form as a field. Shorter fields sit in toolbars, rows and compact dialogs beside controls that round at 8px and 6px, and a 12px corner on a 28px or 24px field reads as a pill next to them. A shortcut key shown inside a field (`FieldKeys`) keeps its own 4px corner, which nests in any of the three.

The height and corner come together from `Input`'s `size` (`default`, `sm`, `xs`) and `SelectTrigger`'s, so a field is never shortened with a height class that leaves the 36px corner on. A field shorter than 28px takes `xs` and its own height class.

**Applies when:** adding or resizing a text field, select or field-like button anywhere in the app.

**Not:**

- The toolbar's own search wells and the address field (`SearchField`, the sidebar's Search, the location row), which are toolbar controls and round at 8px with the buttons around them.
- A field larger than 36px, such as the Apps page's search or a project's name: those keep 12px.
- A reason to round a field to nest in the card around it; only a control in a card's corner nests.

**Sources:**

- Inputs adopted 12px from the designs, 2026-05-19; buttons moved to 8px at every size, 2026-06-26, and fields kept 12px.
- Top-row and toolbar controls settled at 8px for 32px and 6px for 28px, with nesting only for the control in the card's corner, 2026-12-01.
- Shortened fields found rounding at 12px beside 8px controls, and a shortcut key inside a 28px field sitting square in its curve; height and corner tied together in `Input` and `SelectTrigger`, 2026-12-01.
