import { type Feature } from "@/client/lib/release-notes";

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
      <p className="mt-0.5 text-sm leading-5 text-foreground/75">
        {feature.line}
      </p>
    </section>
  );
}
