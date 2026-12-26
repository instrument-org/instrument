/**
 * The middle of an image file as a square PNG, base64, `side` pixels across.
 * Through an `<img>`, which reads an SVG too.
 */
export async function squarePicture(file: Blob, side: number): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    // An SVG with no size of its own reports none and fills the square.
    const width = image.naturalWidth || side;
    const height = image.naturalHeight || side;
    const edge = Math.min(width, height);
    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("No canvas to draw the image on.");
    }
    context.imageSmoothingQuality = "high";
    context.drawImage(
      image,
      (width - edge) / 2,
      (height - edge) / 2,
      edge,
      edge,
      0,
      0,
      side,
      side,
    );
    return canvas
      .toDataURL("image/png")
      .replace(/^data:image\/png;base64,/, "");
  } finally {
    URL.revokeObjectURL(url);
  }
}
