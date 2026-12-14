"""The app icon, drawn in code so the build needs no image files: a dark tile with a teal circuit trace between three
pads (the V of VX). The tray copy carries a small status dot."""
from __future__ import annotations

INK = (12, 17, 26, 255)
INK_EDGE = (50, 64, 86, 255)
ACCENT = (46, 196, 182, 255)
WHITE = (230, 236, 244, 255)
DOTS = {"green": (52, 199, 89, 255), "blue": (76, 160, 230, 255), "amber": (242, 165, 65, 255),
        "red": (235, 87, 87, 255), "grey": (125, 139, 161, 255)}


def app_icon(size: int = 256, dot: str | None = None):
    from PIL import Image, ImageDraw

    s = 4 * size  # drawn large, then shrunk for smooth edges
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, s - 1, s - 1), radius=s // 5, fill=INK, outline=INK_EDGE, width=max(4, s // 64))
    a, b, c = (0.24 * s, 0.26 * s), (0.5 * s, 0.76 * s), (0.76 * s, 0.26 * s)
    d.line([a, b, c], fill=ACCENT, width=int(0.08 * s), joint="curve")
    for x, y in (a, b, c):
        r = 0.08 * s
        d.rectangle((x - r, y - r, x + r, y + r), fill=WHITE)
        r2 = 0.032 * s
        d.ellipse((x - r2, y - r2, x + r2, y + r2), fill=INK)
    if dot:
        r = 0.2 * s
        x = y = s - r - s * 0.02
        d.ellipse((x - r - s * 0.04, y - r - s * 0.04, x + r + s * 0.04, y + r + s * 0.04), fill=INK)
        d.ellipse((x - r, y - r, x + r, y + r), fill=DOTS.get(dot, DOTS["grey"]))
    return img.resize((size, size), Image.LANCZOS)


def save_ico(path: str) -> None:
    """A Windows .ico with every size Explorer and the taskbar ask for."""
    app_icon(256).save(path, format="ICO", sizes=[(16, 16), (20, 20), (24, 24), (32, 32), (40, 40), (48, 48),
                                                  (64, 64), (128, 128), (256, 256)])
