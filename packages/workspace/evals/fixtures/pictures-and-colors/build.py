"""Builds the pictures-and-colors eval's phone photos and mug, beside this file.

    uv run --with pillow python3 -I build.py

Needs a Mac, for `sips` and its Display P3 profile.
"""

import io
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageCms, ImageDraw, ImageEnhance, ImageFilter

HERE = Path(__file__).resolve().parent
DISPLAY_P3 = Path("/System/Library/ColorSync/Profiles/Display P3.icc")


def phone_photos():
    """Two photos as an iPhone takes them: HEIC, in the Display P3 color space
    with its profile inside. Saved again without that profile they come out
    dull. The `-seen.png` of each is what a screen shows, small and in sRGB."""
    out = HERE / "Phone photos"
    out.mkdir(exist_ok=True)
    pots = Image.open(HERE.parent / "image-tool-choice" / "flower-pots.jpg").convert("RGB")
    vivid = ImageEnhance.Color(pots).enhance(1.7)
    side = vivid.crop((300, 200, 1240, 852)).transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    for name, picture in (("IMG_3107", vivid), ("IMG_3108", side)):
        with tempfile.TemporaryDirectory() as folder:
            held = Path(folder) / "photo.png"
            picture.save(held, icc_profile=DISPLAY_P3.read_bytes())
            subprocess.run(["sips", "-s", "format", "heic", "-s", "formatOptions", "85", str(held), "--out", str(out / f"{name}.HEIC")], check=True, capture_output=True)
        wide = ImageCms.ImageCmsProfile(io.BytesIO(DISPLAY_P3.read_bytes()))
        seen = ImageCms.profileToProfile(picture, wide, ImageCms.createProfile("sRGB"))
        seen.resize((picture.width // 4, picture.height // 4), Image.Resampling.BOX).save(HERE / f"{name}-seen.png")


def mug():
    """A mug cut out already, off to one side of its canvas, with a soft
    shadow baked into its see-through part: flattened onto white it turns gray."""
    image = Image.new("RGBA", (1600, 1100), (0, 0, 0, 0))
    shadow = Image.new("RGBA", image.size, (0, 0, 0, 0))
    ImageDraw.Draw(shadow).ellipse([180, 800, 900, 960], fill=(0, 0, 0, 120))
    image.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(28)))
    cup = Image.new("RGBA", image.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(cup)
    draw.arc([640, 420, 900, 740], -100, 100, fill=(24, 110, 118, 255), width=46)
    draw.rounded_rectangle([250, 330, 740, 890], 60, fill=(32, 132, 140, 255))
    draw.rectangle([290, 380, 340, 840], fill=(92, 178, 184, 255))
    draw.ellipse([250, 290, 740, 390], fill=(18, 84, 92, 255))
    image.alpha_composite(cup)
    image.save(HERE / "mug.png")


if __name__ == "__main__":
    phone_photos()
    mug()
