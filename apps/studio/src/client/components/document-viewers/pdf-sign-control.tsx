import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { useSignature, useSignatureEvent } from "@embedpdf/react/signature";
import {
  type MarkSource,
  useStamp,
  useStampState,
} from "@embedpdf/react/stamp";
import { SignatureIcon } from "@phosphor-icons/react/Signature";
import { useRef, useState } from "react";

import { TOOLBAR_ICON_BUTTON_CLASSNAME } from "../toolbar-control";
import { ToolbarTooltip } from "../toolbar-tooltip";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "../ui/popover";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs";

type Point = { x: number; y: number };

/** The pad, in px, drawn at twice the size it is put on a page at. */
const PAD = { height: 120, width: 296 };
const PEN_WIDTH = 2.5;
const INK = "#1c2f6b";
const PAGE_SCALE = 0.5;
const TYPED_FONT = "times-italic";
/** How wide a typed letter is on the page, about, in points. */
const TYPED_LETTER_WIDTH = 9;
const TYPED_WIDTH = { max: 220, min: 48 };

/**
 * The signature last made, to sign again with while the app is open. In
 * memory only: a signature is never written anywhere but the files it is put
 * in.
 */
let lastSignature: { strokes: Point[][]; typed: string; way: "draw" | "type" } =
  { strokes: [], typed: "", way: "draw" };

/**
 * Puts a drawn or typed signature on the page. Pressed in the toolbar, the
 * signature follows the pointer to where it is clicked; opened by pressing a
 * form's empty signature field, it goes in that field. It is the picture of
 * a signature, with no certificate behind it.
 */
export function PdfSignControl({ onSigned }: { onSigned: () => void }) {
  const stamp = useStamp();
  const signature = useSignature();
  const isPlacing = useStampState((state) => state.armedAsset !== null);
  // A file can allow its fields to be filled in and nothing put on its pages.
  const canPlace = stamp.canPlace();
  const [isOpen, setOpen] = useState(false);
  const [field, setField] = useState<
    null | Parameters<typeof signature.fillField>[0]
  >(null);
  const libraryId = useRef<Promise<string>>(undefined);

  useSignatureEvent(
    (events) => events.onTargetChanged,
    (event) => {
      if (event.field) {
        setField(event.field);
        setOpen(true);
      }
    },
  );
  useSignatureEvent(
    (events) => events.onFilled,
    () => {
      stamp.disarm();
    },
  );

  const close = () => {
    setOpen(false);
    setField(null);
    signature.setTarget(null);
  };

  const sign = async (mark: MarkSource, targetWidth: number) => {
    const into = field;
    close();
    onSigned();
    try {
      if (libraryId.current === undefined) {
        libraryId.current = stamp
          .createLibrary("Signatures", { kind: "signatures" })
          .then(({ library }) => library.id);
      }
      const { asset } = await stamp.createAsset({
        kind: "signature",
        label: "Signature",
        libraryId: await libraryId.current,
        mark,
        name: "signature",
      });
      if (into) {
        await signature.fillField(into, { assetId: asset.id });
      } else {
        await stamp.armAsset(asset.id, { targetWidth });
      }
    } catch (error) {
      libraryId.current = undefined;
      toast.error("Couldn’t add the signature", { cause: error });
    }
  };

  return (
    <Popover
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
      open={isOpen}
    >
      <PopoverAnchor asChild>
        <div className="shrink-0">
          {canPlace && (
            <ToolbarTooltip label="Sign">
              <button
                aria-expanded={isOpen}
                aria-label="Sign"
                aria-pressed={isOpen || isPlacing}
                className={cn(
                  TOOLBAR_ICON_BUTTON_CLASSNAME,
                  "aria-pressed:bg-foreground/8 aria-pressed:text-foreground",
                )}
                onClick={() => {
                  if (isPlacing) {
                    stamp.disarm();
                  } else if (isOpen) {
                    close();
                  } else {
                    setOpen(true);
                  }
                }}
                type="button"
              >
                <SignatureIcon className="size-4" />
              </button>
            </ToolbarTooltip>
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        className="w-auto p-3"
        onInteractOutside={(event) => {
          // The button closes it itself.
          if (
            event.target instanceof Element &&
            event.target.closest("[aria-expanded=true]")
          ) {
            event.preventDefault();
          }
        }}
      >
        <SignaturePad
          onSign={(mark, width) => {
            void sign(mark, width);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function SignaturePad({
  onSign,
}: {
  onSign: (mark: MarkSource, targetWidth: number) => void;
}) {
  const [way, setWay] = useState(lastSignature.way);
  const [strokes, setStrokes] = useState(lastSignature.strokes);
  const [typed, setTyped] = useState(lastSignature.typed);
  const name = typed.trim();
  const canSign = way === "draw" ? strokes.length > 0 : name !== "";

  const sign = () => {
    if (!canSign) {
      return;
    }
    lastSignature = { strokes, typed, way };
    if (way === "draw") {
      const across = strokes.flat().map(({ x }) => x);
      onSign(
        { color: INK, kind: "ink", strokes, strokeWidth: PEN_WIDTH },
        Math.max(
          (Math.max(...across) - Math.min(...across) + PEN_WIDTH) * PAGE_SCALE,
          PEN_WIDTH,
        ),
      );
    } else {
      onSign(
        { color: INK, fontFamily: TYPED_FONT, kind: "text", text: name },
        Math.min(
          Math.max(name.length * TYPED_LETTER_WIDTH, TYPED_WIDTH.min),
          TYPED_WIDTH.max,
        ),
      );
    }
  };

  return (
    <form
      className="flex flex-col gap-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        sign();
      }}
      style={{ width: PAD.width }}
    >
      <Tabs
        onValueChange={(value) => {
          setWay(value === "type" ? "type" : "draw");
        }}
        value={way}
      >
        <TabsList className="h-8 w-full">
          <TabsTrigger className="text-[13px]" value="draw">
            Draw
          </TabsTrigger>
          <TabsTrigger className="text-[13px]" value="type">
            Type
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {way === "draw" ? (
        <DrawingPad onChange={setStrokes} strokes={strokes} />
      ) : (
        <>
          <div
            className="grid place-items-center overflow-hidden rounded-lg bg-white px-3 ring-1 ring-black/10"
            style={{ color: INK, height: PAD.height - 42 }}
          >
            <span className="max-w-full truncate font-[Times,'Times_New_Roman',serif] text-3xl italic">
              {name}
            </span>
          </div>
          <Input
            aria-label="Your name"
            autoFocus
            className="h-8"
            onChange={(event) => {
              setTyped(event.target.value);
            }}
            placeholder="Your name"
            value={typed}
          />
        </>
      )}
      <div className="flex items-center justify-between">
        <Button
          className={cn(!canSign && "invisible")}
          onClick={() => {
            if (way === "draw") {
              setStrokes([]);
            } else {
              setTyped("");
            }
          }}
          size="sm"
          type="button"
          variant="ghost"
        >
          Clear
        </Button>
        <Button disabled={!canSign} size="sm" type="submit" variant="brand">
          Add signature
        </Button>
      </div>
    </form>
  );
}

/** White in both themes, as the page the signature goes on is. */
function DrawingPad({
  onChange,
  strokes,
}: {
  onChange: (strokes: Point[][]) => void;
  strokes: Point[][];
}) {
  const [stroke, setStroke] = useState<null | Point[]>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const strokeRef = useRef<null | Point[]>(null);

  const pointsOf = (events: readonly PointerEvent[]): Point[] => {
    const box = svgRef.current?.getBoundingClientRect();
    return box
      ? events.map(({ clientX, clientY }) => ({
          x: clientX - box.left,
          y: clientY - box.top,
        }))
      : [];
  };
  const finish = () => {
    const drawn = strokeRef.current;
    strokeRef.current = null;
    setStroke(null);
    if (drawn && drawn.length > 1) {
      onChange([...strokes, drawn]);
    }
  };

  return (
    <svg
      aria-label="Draw your signature"
      className="cursor-crosshair touch-none rounded-lg bg-white ring-1 ring-black/10"
      height={PAD.height}
      onPointerCancel={finish}
      onPointerDown={(event) => {
        if (event.button !== 0) {
          return;
        }
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        strokeRef.current = pointsOf([event.nativeEvent]);
        setStroke(strokeRef.current);
      }}
      onPointerMove={(event) => {
        if (!strokeRef.current) {
          return;
        }
        strokeRef.current = [
          ...strokeRef.current,
          ...pointsOf(event.nativeEvent.getCoalescedEvents()),
        ];
        setStroke(strokeRef.current);
      }}
      onPointerUp={finish}
      ref={svgRef}
      role="img"
      width={PAD.width}
    >
      <line
        className="stroke-black/15"
        x1={16}
        x2={PAD.width - 16}
        y1={PAD.height - 30}
        y2={PAD.height - 30}
      />
      {[...strokes, ...(stroke ? [stroke] : [])].map((points, index) => (
        <polyline
          fill="none"
          key={index}
          points={points.map(({ x, y }) => `${x},${y}`).join(" ")}
          stroke={INK}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={PEN_WIDTH}
        />
      ))}
    </svg>
  );
}
