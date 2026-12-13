import { motion } from "motion/react";
import * as React from "react";

type BrandIconProps = React.SVGProps<SVGSVGElement> & {
  ref?: React.Ref<SVGSVGElement>;
  size?: number | string;
};

const brandIconGlyphPath =
  "M436.675 331.78C408.481 401.395 340.226 450.5 260.5 450.5C180.774 450.5 112.519 401.395 84.3252 331.78H436.675ZM446.977 223.906C449.287 235.748 450.5 247.982 450.5 260.5C450.5 274.88 448.899 288.886 445.872 302.352H314.801C293.139 302.351 275.578 284.791 275.578 263.129C275.578 241.467 293.139 223.906 314.801 223.906H446.977ZM210.199 223.906C231.861 223.906 249.422 241.467 249.422 263.129C249.422 284.791 231.861 302.352 210.199 302.352H75.1279C72.1008 288.886 70.5 274.88 70.5 260.5C70.5 247.982 71.7131 235.748 74.0234 223.906H210.199ZM260.5 70.5C342.227 70.5 411.9 122.101 438.721 194.5H82.2793C109.1 122.101 178.773 70.5 260.5 70.5Z";

const brandIconGlyphOutlinePaths = [
  "M82.2793 194.5C109.1 122.101 178.773 70.5 260.5 70.5C342.227 70.5 411.9 122.101 438.721 194.5H82.2793Z",
  "M74.0234 223.906H210.199C231.861 223.906 249.422 241.467 249.422 263.129C249.422 284.791 231.861 302.352 210.199 302.352H75.1279C72.1008 288.886 70.5 274.88 70.5 260.5C70.5 247.982 71.7131 235.748 74.0234 223.906Z",
  "M446.977 223.906C449.287 235.748 450.5 247.982 450.5 260.5C450.5 274.88 448.899 288.886 445.872 302.352H314.801C293.139 302.351 275.578 284.791 275.578 263.129C275.578 241.467 293.139 223.906 314.801 223.906H446.977Z",
  "M84.3252 331.78H436.675C408.481 401.395 340.226 450.5 260.5 450.5C180.774 450.5 112.519 401.395 84.3252 331.78Z",
];

const brandIconFillTransition = {
  duration: 0.39,
  ease: "easeOut",
} as const;

const brandIconOutlinePathVariants = {
  hover: (index: number) => ({
    opacity: 1,
    pathLength: 1,
    transition: {
      delay: 0.07 + index * 0.09,
      duration: 0.49,
      ease: "easeInOut" as const,
    },
  }),
  rest: {
    opacity: 0,
    pathLength: 0,
    transition: {
      duration: 0.18,
      ease: "easeOut" as const,
    },
  },
};

export const BrandIconGlyph = ({
  className,
  ref,
  size,
  ...props
}: BrandIconProps) => {
  return (
    <svg
      className={className}
      fill="none"
      height={size}
      ref={ref}
      viewBox="0 0 520 520"
      width={size}
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      <path d={brandIconGlyphPath} fill="currentColor" />
    </svg>
  );
};

/**
 * The glyph as a line icon, for a row of them: the disc's edge and the three
 * gaps between its four shapes, drawn as strokes on Phosphor's 256 grid. The
 * four shapes outlined one by one close up into a blot at 14px. The box is
 * cropped so the disc is 13px across in a 14px slot, the room its two inner
 * lines need, and the stroke thinned by as much, so on screen it is still
 * Phosphor's bold weight, the app's own (`ICON_CONTEXT_VALUE`).
 *
 * `gradient` strokes it in the brand's teal, light at the top left to dark at
 * the bottom right, for the mark standing as Instrument's own logo among
 * other services' rather than as one icon in a row. Its stroke is a little
 * thinner there, for the 22px it is drawn at.
 */
export const LineBrandIconGlyph = ({
  className,
  gradient = false,
}: {
  className?: string;
  gradient?: boolean;
}) => {
  // Each one drawn gets a gradient of its own, so none leans on another's.
  const gradientId = React.useId();
  return (
    <svg
      aria-hidden
      className={className}
      fill="none"
      stroke={gradient ? `url(#${gradientId})` : "currentColor"}
      strokeLinecap="round"
      strokeWidth={gradient ? 19 : 22}
      viewBox="12 12 232 232"
      xmlns="http://www.w3.org/2000/svg"
    >
      {gradient && (
        <defs>
          <linearGradient
            gradientUnits="userSpaceOnUse"
            id={gradientId}
            x1="52"
            x2="204"
            y1="28"
            y2="228"
          >
            {/* Lighter on a dark ground, where the dark end would sink into it. */}
            <stop
              className="dark:[stop-color:#8fdccb]"
              offset="0"
              stopColor="#5cc7b0"
            />
            <stop
              className="dark:[stop-color:#3fa893]"
              offset="0.5"
              stopColor="#0e7869"
            />
            <stop
              className="dark:[stop-color:#23806f]"
              offset="1"
              stopColor="#0a4a42"
            />
          </linearGradient>
        </defs>
      )}
      {/* One path, so the stroke is painted once: as shapes of their own, a
          see-through color doubled where the lines meet the circle. */}
      <path d="M32 128a96 96 0 1 0 192 0a96 96 0 1 0-192 0ZM36 100H220M36 156H220M128 100V156" />
    </svg>
  );
};

/**
 * The glyph that, under the pointer, fades its fill and draws its four
 * shapes in outline one after another, and takes the outline back as the
 * pointer leaves.
 */
export const AnimatedOutlineBrandIconGlyph = ({
  className,
  ref,
  size,
}: {
  className?: string;
  ref?: React.Ref<SVGSVGElement>;
  size?: number | string;
}) => {
  return (
    <motion.svg
      animate="rest"
      className={className}
      fill="none"
      height={size}
      initial={false}
      ref={ref}
      viewBox="0 0 520 520"
      whileHover="hover"
      width={size}
      xmlns="http://www.w3.org/2000/svg"
    >
      <motion.path
        d={brandIconGlyphPath}
        fill="currentColor"
        transition={brandIconFillTransition}
        variants={{
          hover: { opacity: 0, scale: 0.97 },
          rest: { opacity: 1 },
        }}
      />
      <motion.g
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="9"
      >
        {brandIconGlyphOutlinePaths.map((path, index) => (
          <motion.path
            custom={index}
            d={path}
            key={path}
            variants={brandIconOutlinePathVariants}
          />
        ))}
      </motion.g>
    </motion.svg>
  );
};
