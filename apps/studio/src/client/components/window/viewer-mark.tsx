import { type ViewerInfo, viewerIconUrl } from "@/shared/viewers";
import { EyeIcon } from "@phosphor-icons/react/Eye";

/** A viewer's own icon where it has one, else a plain mark for any viewer. */
export function ViewerMark({
  className,
  viewer,
}: {
  className: string;
  viewer: Pick<ViewerInfo, "iconVersion" | "id">;
}) {
  return viewer.iconVersion === undefined ? (
    <EyeIcon className={className} />
  ) : (
    <img
      alt=""
      className={className}
      src={viewerIconUrl({ id: viewer.id, version: viewer.iconVersion })}
    />
  );
}
