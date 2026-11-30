import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { SEND_KEY } from "@/client/lib/send-key";

/**
 * The send key (`takeSendKey`) shown inside the button it presses, lightly,
 * and left out of the button's name.
 */
export function SendKeys() {
  return (
    <span aria-hidden className="opacity-80">
      <ShortcutKeys accelerator={SEND_KEY} />
    </span>
  );
}
