import { Markdown } from "@/client/components/markdown";
import { Prose } from "@/client/components/prose";
import { useOpenGestures } from "@/client/hooks/use-open-target";
import { type Feature, type FeatureLink } from "@/client/lib/release-notes";
import { openTargetOfHref } from "@/client/lib/open-target";
import { cn } from "@/client/lib/utils";

/** A feature a release leads with: its video or picture once there is one, its name, and its line. */
export function FeatureCard({ feature }: { feature: Feature }) {
  const media = feature.media;
  const frame =
    "mb-3 aspect-[3/2] w-full max-w-md rounded-lg bg-foreground/4 object-cover object-top ring-1 ring-foreground/8";
  return (
    <section className="min-w-0">
      {media?.video ? (
        <video
          autoPlay
          className={frame}
          loop
          muted
          playsInline
          poster={media.poster}
          src={media.video}
        />
      ) : (
        media && <img alt="" className={frame} src={media.poster} />
      )}
      <h3 className="text-[15px] font-semibold">{feature.title}</h3>
      <Prose
        className="mt-0.5 text-foreground/75 prose-p:my-0"
        headings="session"
        size="sm"
      >
        <Markdown markdown={feature.line} />
      </Prose>
      {feature.link && (
        <FeatureLinkButton className="mt-1.5 text-sm" link={feature.link} />
      )}
    </section>
  );
}

/**
 * A feature's link to try it, named by the notes' own words: a screen of the
 * app opens here, and anything else opens as a link in a reply would.
 */
export function FeatureLinkButton({
  className,
  link,
  onOpen,
}: {
  className?: string;
  link: FeatureLink;
  onOpen?: () => void;
}) {
  const gestures = useOpenGestures(
    openTargetOfHref(link.href) ?? { kind: "page", url: link.href },
  );
  return (
    <button
      className={cn("font-medium text-brand-text hover:underline", className)}
      onAuxClick={gestures.onAuxClick}
      onClick={(event) => {
        gestures.onClick(event);
        onOpen?.();
      }}
      onContextMenu={gestures.onContextMenu}
      type="button"
    >
      {link.label}
    </button>
  );
}
