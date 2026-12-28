import { createContext, type ReactNode, useContext, useState } from "react";

const PortalContainerContext = createContext<HTMLElement | undefined>(
  undefined,
);

export function PortalContainerProvider({ children }: { children: ReactNode }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);

  return (
    <PortalContainerContext value={container ?? undefined}>
      {children}
      <div
        // `data-slot` is what the stylesheet keeps everything portalled here
        // out of the window's drag region by.
        data-slot="portal-container"
        ref={setContainer}
      />
    </PortalContainerContext>
  );
}

// The scoped portal target for the current subtree, or `override` when a caller
// already has an explicit container (e.g. a Radix `container` prop). Defaults to
// `body` outside scoped containers, matching Radix's native Portal behavior for
// chrome and app-wide overlays.
export function usePortalContainer(
  override?: DocumentFragment | Element | null,
) {
  const container = useContext(PortalContainerContext);
  return override ?? container;
}
