#!/usr/bin/env python3
"""Generate the app icons: the oak leaf on a gold tile.

The leaf is not drawn here -- it is `data/icons/trees/oak.png`, the same
hand-drawn art the tree inspector uses and the homepage shows top left
(`assets/home/map-icons/oak.png`). That oak is the logo everywhere: it is
composited onto a gold ground for the home screen icon and the favicon,
and copied bare to `trees/logo.png` for the loading screen and the
first-visit card.
"""

from PIL import Image, ImageDraw
import os
import glob
import shutil

OUT = os.path.join(os.path.dirname(__file__), "../data/icons")
HOME = os.path.join(os.path.dirname(__file__), "../assets/home")
NATIVE = os.path.join(os.path.dirname(__file__), "../native")
RESOURCES = os.path.join(NATIVE, "resources")
IOS_ICON = os.path.join(
    NATIVE, "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png")
IOS_CLIP_ICON = os.path.join(
    NATIVE, "ios/App/Clip/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png")
ANDROID_RES = os.path.join(NATIVE, "android/app/src/main/res")
# Legacy launcher icons are 48dp based, adaptive layers 108dp based.
ANDROID_DENSITIES = {
    "mdpi": (48, 108), "hdpi": (72, 162), "xhdpi": (96, 216),
    "xxhdpi": (144, 324), "xxxhdpi": (192, 432),
}
SPLASH_GREEN = (36, 56, 47)     # #24382f -- the app's green, also the WebView background
SPLASH_TILE = 0.30              # the icon tile's share of the splash's short side
IOS_SPLASH = os.path.join(NATIVE, "ios/App/App/Assets.xcassets/Splash.imageset")
# ldpi is left as capacitor generated it: no device that small is supported.

LEAF        = "trees/oak.png"   # the English oak leaf, drawn at 256 px
GOLD_TOP    = (247, 220, 130)   # #f7dc82 -- gradient starts top-left
GOLD_BOTTOM = (226, 161, 60)    # #e2a13c -- and ends bottom-right
LEAF_HEIGHT = 0.62              # leaf height as a fraction of the tile
MASKABLE_LEAF_HEIGHT = 0.50     # smaller, to clear Android's circular crop
FAVICON_LEAF_HEIGHT = 0.92      # larger leaf: a tab draws this at 16 px
ADMIN_TOP    = (127, 209, 214)  # #7fd1d6 -- light teal, top-left
ADMIN_BOTTOM = (74, 167, 181)   # #4aa7b5 -- fading to a deeper teal


def gold_tile(size, top=GOLD_TOP, bottom=GOLD_BOTTOM):
    """A square of a gradient (gold by default), top-left to bottom-right."""
    tile = Image.new("RGB", (size, size))
    pixels = tile.load()
    span = max(1, (size - 1) * 2)
    for y in range(size):
        for x in range(size):
            t = (x + y) / span
            pixels[x, y] = tuple(
                round(a + (b - a) * t) for a, b in zip(top, bottom)
            )
    return tile


def round_corners(tile, radius):
    """Knock the corners out of a tile so it sits on any wallpaper."""
    mask = Image.new("L", tile.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, tile.size[0] - 1, tile.size[1] - 1], radius=radius, fill=255
    )
    out = tile.convert("RGBA")
    out.putalpha(mask)
    return out


def place_leaf(tile, height_fraction):
    """Centre the oak leaf on the tile, scaled by its own height."""
    leaf = Image.open(os.path.join(OUT, LEAF)).convert("RGBA")
    box = leaf.getbbox()                      # the art, minus its transparent margin
    leaf = leaf.crop(box)

    size = tile.size[0]
    scale = (size * height_fraction) / leaf.height
    leaf = leaf.resize(
        (max(1, round(leaf.width * scale)), max(1, round(leaf.height * scale))),
        Image.LANCZOS,
    )

    tile.alpha_composite(
        leaf, ((size - leaf.width) // 2, (size - leaf.height) // 2)
    )
    return tile


def make_icon(size, path, shape="rounded", height_fraction=LEAF_HEIGHT,
              top=GOLD_TOP, bottom=GOLD_BOTTOM):
    """Write one leaf-on-gold icon.

    shape="rounded" leaves the corners transparent, for the manifest icons.
    shape="square" bleeds the gold to the edge: Apple ignores transparency and
    Android crops the maskable icon to a circle, so neither wants corners.
    """
    tile = gold_tile(size, top, bottom)
    if shape == "rounded":
        tile = round_corners(tile, max(4, int(size * 0.19)))
    else:
        tile = tile.convert("RGBA")

    tile = place_leaf(tile, height_fraction)

    if shape == "square":
        tile = tile.convert("RGB")
    tile.save(path, "PNG", optimize=True)
    print(f"  wrote {path}")


def admin_from_mark(mark, shape):
    """Recolour an app mark's gold ground to the admin teal, keeping the leaf.

    Pixels whose red is not below green and blue are the warm ground; the
    green leaf is left alone. Alpha is kept, so a rounded mark stays rounded.
    """
    tile = mark.convert("RGBA")
    w, h = tile.size
    pixels = tile.load()
    span = max(1, 2 * (w - 1))
    for y in range(h):
        for x in range(w):
            r, g, b, a = pixels[x, y]
            if a == 0 or not (r >= g and r >= b):
                continue
            t = (x + y) / span
            pixels[x, y] = tuple(
                round(c0 + (c1 - c0) * t) for c0, c1 in zip(ADMIN_TOP, ADMIN_BOTTOM)
            ) + (a,)
    if shape == "rounded":
        tile = round_corners(tile, max(4, int(w * 0.19)))
    return tile


def circle_crop(tile):
    """Mask a tile to a circle (anti-aliased by drawing the mask at 4x)."""
    size = tile.size[0]
    mask = Image.new("L", (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, size * 4 - 1, size * 4 - 1], fill=255)
    out = tile.convert("RGBA")
    out.putalpha(mask.resize((size, size), Image.LANCZOS))
    return out


def save(image, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    image.save(path, "PNG", optimize=True)
    print(f"  wrote {path}")


def splash_image(width, height):
    """The launch screen: the PWA icon tile centred on the app's green."""
    canvas = Image.new("RGB", (width, height), SPLASH_GREEN)
    side = round(min(width, height) * SPLASH_TILE)
    tile = place_leaf(round_corners(gold_tile(side), max(4, int(side * 0.19))),
                      LEAF_HEIGHT)
    canvas.paste(tile, ((width - side) // 2, (height - side) // 2), tile)
    return canvas


def make_native_splash():
    """Write the 2732px sources and refresh every splash image at its own size."""
    for name in ("splash.png", "splash-dark.png"):
        save(splash_image(2732, 2732), os.path.join(RESOURCES, name))
    existing = glob.glob(os.path.join(IOS_SPLASH, "*.png")) + glob.glob(
        os.path.join(ANDROID_RES, "drawable*", "splash.png"))
    for path in sorted(existing):
        with Image.open(path) as old:
            width, height = old.size
        save(splash_image(width, height), path)


def make_native_icons():
    """The installed iOS and Android icons: the same oak on the same gold.

    native/resources/ keeps the 1024px sources for reference; the platform
    files are written here directly, so there is no @capacitor/assets step.
    """
    # Sources. Apple wants opaque full bleed; Android's adaptive icon wants a
    # gold background layer and a transparent oak layer inside its safe zone.
    make_icon(1024, os.path.join(RESOURCES, "icon-only.png"), shape="square")
    save(gold_tile(1024).convert("RGBA"), os.path.join(RESOURCES, "icon-background.png"))
    save(place_leaf(Image.new("RGBA", (1024, 1024), (0, 0, 0, 0)), MASKABLE_LEAF_HEIGHT),
         os.path.join(RESOURCES, "icon-foreground.png"))

    make_icon(1024, IOS_ICON, shape="square")
    make_icon(1024, IOS_CLIP_ICON, shape="square")

    for density, (legacy, layer) in ANDROID_DENSITIES.items():
        folder = os.path.join(ANDROID_RES, f"mipmap-{density}")
        save(place_leaf(round_corners(gold_tile(legacy), max(4, int(legacy * 0.19))),
                        LEAF_HEIGHT), os.path.join(folder, "ic_launcher.png"))
        save(circle_crop(place_leaf(gold_tile(legacy).convert("RGBA"),
                                    MASKABLE_LEAF_HEIGHT)),
             os.path.join(folder, "ic_launcher_round.png"))
        save(gold_tile(layer).convert("RGBA"),
             os.path.join(folder, "ic_launcher_background.png"))
        save(place_leaf(Image.new("RGBA", (layer, layer), (0, 0, 0, 0)),
                        MASKABLE_LEAF_HEIGHT),
             os.path.join(folder, "ic_launcher_foreground.png"))


if __name__ == "__main__":
    print("Generating oak-leaf app icons…")
    # Read the app marks first: the admin icons are derived from them below.
    with Image.open(os.path.join(OUT, "favicon.png")) as im:
        favicon_mark = im.convert("RGBA").copy()
    with Image.open(os.path.join(OUT, "apple-touch-icon.png")) as im:
        touch_mark = im.convert("RGBA").copy()
    make_icon(192, os.path.join(OUT, "icon-192.png"))
    make_icon(512, os.path.join(OUT, "icon-512.png"))
    make_icon(512, os.path.join(OUT, "icon-maskable-512.png"),
              shape="square", height_fraction=MASKABLE_LEAF_HEIGHT)
    make_icon(180, os.path.join(OUT, "apple-touch-icon.png"), shape="square")
    make_icon(128, os.path.join(OUT, "favicon.png"), shape="rounded",
              height_fraction=FAVICON_LEAF_HEIGHT)

    # The admin icons are the app mark recoloured to teal, so the tab and iOS
    # home-screen icon are told apart from the app's at a glance. They come
    # from the marks read before the app icons were rewritten above.
    for mark, shape, name in ((favicon_mark, "rounded", "admin-favicon.png"),
                              (touch_mark, "square", "admin-apple-touch-icon.png")):
        path = os.path.join(OUT, name)
        admin = admin_from_mark(mark, shape)
        if shape == "square":
            admin = admin.convert("RGB")
        admin.save(path, "PNG", optimize=True)
        print(f"  wrote {path}")

    # The bare oak is the logo on the loading screen and first-visit card.
    shutil.copyfile(os.path.join(OUT, LEAF), os.path.join(OUT, "trees/logo.png"))

    # The homepage keeps independent copies: it never loads app assets.
    shutil.copyfile(os.path.join(OUT, "favicon.png"), os.path.join(HOME, "favicon.png"))
    shutil.copyfile(os.path.join(OUT, "apple-touch-icon.png"),
                    os.path.join(HOME, "apple-touch-icon.png"))

    make_native_icons()
    make_native_splash()

    print("Done.")
