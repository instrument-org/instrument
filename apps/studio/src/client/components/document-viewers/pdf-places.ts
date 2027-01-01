import { type PageDestination } from "@embedpdf/react/link";
import { type StageCapability } from "@embedpdf/react/stage";

/**
 * Goes to a place in the document at the zoom the reader is at, where a
 * place can also ask for one of its own.
 */
export function goToPlace(
  stage: StageCapability,
  destination: PageDestination,
) {
  const y = "y" in destination ? destination.y : null;
  if (y === null) {
    stage.goToPage(destination.page, { behavior: "instant" });
    return;
  }
  stage.goToDestination(
    {
      kind: "xyz",
      page: destination.page,
      x: "x" in destination ? destination.x : null,
      y,
      zoom: null,
    },
    { behavior: "instant" },
  );
}
