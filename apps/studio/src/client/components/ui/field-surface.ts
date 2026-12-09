/**
 * The fill and edge of a field: `Input`, `Textarea`, `SelectTrigger`,
 * `InputGroup` and a button drawn as one (`input-select`).
 *
 * In light it is a white fill whose edge is the ring in `shadow-sm`. In dark
 * it is a faint fill with a border, and no shadow: the ring `shadow-sm` has
 * there would draw a second line around the border.
 *
 * Each field sets its own focus outline, 3px of the ring color at half
 * strength. In dark that much grey around a field reads as a heavy frame, so
 * there the border takes the ring color and the outline drops to a quarter.
 */
export const fieldSurface =
  "border-0 bg-linear-to-b from-white to-[#fafaf9] shadow-sm dark:border dark:border-input dark:bg-input/30 dark:bg-none dark:from-transparent dark:to-transparent dark:shadow-none dark:not-aria-invalid:focus-visible:border-ring dark:focus-visible:outline-ring/25";

/** The same dark focus for `InputGroup`, whose control inside it has the keyboard. */
export const fieldGroupFocus =
  "dark:has-[[data-slot=input-group-control]:focus-visible]:border-ring dark:has-[[data-slot=input-group-control]:focus-visible]:outline-ring/25";
