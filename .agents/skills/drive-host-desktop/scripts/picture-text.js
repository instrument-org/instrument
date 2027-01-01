// Reads the words in a picture with Apple's text recognition and prints them
// as JSON: each line's text, the middle of its box and its size, in the
// picture's own pixels. Run on this Mac as `osascript -l JavaScript picture-text.js <file>`,
// so it needs no compiler, and nothing leaves the computer. About 0.25 s a
// picture; the first one ever read on a Mac takes around 30 s while the system
// prepares its model.

/* oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access, typescript/no-unsafe-return, typescript/restrict-plus-operands, typescript/restrict-template-expressions -- `$`, the bridge to Apple's frameworks, has no types */

ObjC.import("AppKit");
ObjC.import("Vision");

// oxlint-disable-next-line no-unused-vars -- osascript calls `run` by name
function run([file]) {
  const image = $.NSImage.alloc.initWithContentsOfFile(file);
  if (image.isNil()) throw new Error(`No picture at ${file}.`);
  const pixels = image.CGImageForProposedRectContextHints(null, $(), $());
  const width = Number($.CGImageGetWidth(pixels));
  const height = Number($.CGImageGetHeight(pixels));
  const request = $.VNRecognizeTextRequest.alloc.init;
  request.recognitionLevel = $.VNRequestTextRecognitionLevelAccurate;
  request.usesLanguageCorrection = false;
  $.VNImageRequestHandler.alloc
    .initWithCGImageOptions(
      doubled(pixels, width, height),
      $.NSDictionary.dictionary,
    )
    .performRequestsError($([request]), null);
  const lines = [];
  for (let index = 0; index < request.results.count; index++) {
    const found = request.results.objectAtIndex(index);
    const best = found.topCandidates(1);
    if (best.count === 0) continue;
    const { origin, size } = found.boundingBox;
    lines.push({
      h: Math.round(size.height * height),
      text: best.objectAtIndex(0).string.js.trim(),
      w: Math.round(size.width * width),
      x: Math.round((origin.x + size.width / 2) * width),
      // Vision measures from the bottom left, a click from the top left.
      y: Math.round((1 - origin.y - size.height / 2) * height),
    });
  }
  return JSON.stringify(lines);
}

/** The picture at twice its size, since recognition skips whole lines of a dialog's small print at the size a driver sends. */
function doubled(pixels, width, height) {
  const canvas = $.CGBitmapContextCreate(
    null,
    width * 2,
    height * 2,
    8,
    0,
    $.CGColorSpaceCreateDeviceRGB(),
    $.kCGImageAlphaPremultipliedLast,
  );
  $.CGContextDrawImage(
    canvas,
    $.CGRectMake(0, 0, width * 2, height * 2),
    pixels,
  );
  return $.CGBitmapContextCreateImage(canvas);
}
