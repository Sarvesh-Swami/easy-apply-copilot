# Classic desktop-era icons (original artwork: 2.5D, dark outlines, beige PCs).
# In use: setup_C -> assets/icons/setup-classic.ico, start_C -> assets/icons/start-classic.ico (setup.bat's shortcuts).
# Re-draw:  python assets/icons/make_icons.py <out folder>   (writes all six options as .ico + .png previews)
import io, struct, sys, math
from PIL import Image, ImageDraw, ImageFilter

OUTL = (38, 38, 42, 255)


class Canvas:
    def __init__(self, n, ss=6):
        self.n, self.S = n, n * ss
        self.im = Image.new("RGBA", (self.S, self.S), (0, 0, 0, 0))
        self.u = self.S / 32.0

    def P(self, pts):
        return [(x * self.u, y * self.u) for x, y in pts]

    def mask(self, pts):
        m = Image.new("L", self.im.size, 0); ImageDraw.Draw(m).polygon(self.P(pts), fill=255); return m

    def grad(self, c1, c2, box=None, horizontal=False):
        w, h = self.im.size
        g = Image.new("RGBA", (1, 256) if not horizontal else (256, 1))
        for i in range(256):
            t = i / 255; col = tuple(int(c1[k] + (c2[k] - c1[k]) * t) for k in range(4))
            g.putpixel((0, i) if not horizontal else (i, 0), col)
        if box:
            x0, y0, x1, y1 = [v * self.u for v in box]
            gi = g.resize((max(1, int(x1 - x0)), max(1, int(y1 - y0))), Image.BILINEAR)
            out = Image.new("RGBA", (w, h), c1 if not horizontal else c1); out.paste(gi, (int(x0), int(y0)))
            if horizontal: pass
            return out
        return g.resize((w, h), Image.BILINEAR)

    def fill(self, pts, c1, c2=None, box=None, horizontal=False, outline=True, ow=0.55):
        m = self.mask(pts)
        if c2 is None:
            layer = Image.new("RGBA", self.im.size, c1)
        else:
            if box is None:
                xs = [p[0] for p in pts]; ys = [p[1] for p in pts]; box = (min(xs), min(ys), max(xs), max(ys))
            layer = self.grad(c1, c2, box, horizontal)
        self.im.alpha_composite(Image.composite(layer, Image.new("RGBA", self.im.size, (0, 0, 0, 0)), m))
        if outline:
            ImageDraw.Draw(self.im).line(self.P(pts + [pts[0]]), fill=OUTL, width=max(1, int(self.u * ow)), joint="curve")

    def ellipse(self, box, c1, c2=None, outline=True, ow=0.55, hole=None):
        m = Image.new("L", self.im.size, 0); d = ImageDraw.Draw(m); b = [v * self.u for v in box]; d.ellipse(b, fill=255)
        if hole: d.ellipse([v * self.u for v in hole], fill=0)
        layer = Image.new("RGBA", self.im.size, c1) if c2 is None else self.grad(c1, c2, box)
        self.im.alpha_composite(Image.composite(layer, Image.new("RGBA", self.im.size, (0, 0, 0, 0)), m))
        if outline:
            ImageDraw.Draw(self.im).ellipse(b, outline=OUTL, width=max(1, int(self.u * ow)))
            if hole: ImageDraw.Draw(self.im).ellipse([v * self.u for v in hole], outline=OUTL, width=max(1, int(self.u * ow * .8)))

    def line(self, pts, col, w):
        ImageDraw.Draw(self.im).line(self.P(pts), fill=col, width=max(1, int(self.u * w)))

    def rect(self, box, col):
        ImageDraw.Draw(self.im).rectangle([v * self.u for v in box], fill=col)

    def shadow(self, pts, dx=1.2, dy=1.2, blur=1.0, a=90):
        m = Image.new("L", self.im.size, 0); ImageDraw.Draw(m).polygon(self.P([(x + dx, y + dy) for x, y in pts]), fill=a)
        sh = Image.new("RGBA", self.im.size, (0, 0, 0, 0)); sh.putalpha(m.filter(ImageFilter.GaussianBlur(self.u * blur)))
        self.im.alpha_composite(sh)

    def out(self):
        return self.im.resize((self.n, self.n), Image.LANCZOS)


# ---------- parts ----------
BEIGE = ((244, 238, 214, 255), (206, 196, 164, 255))
BEIGE_SIDE = ((210, 200, 170, 255), (172, 162, 130, 255))
BEIGE_TOP = ((252, 248, 232, 255), (226, 218, 190, 255))


def monitor(c, x, y, w, h, d=2.0, screen="blue", stand=True):
    """beige CRT, front face at (x,y,w,h), depth d up-right. Returns the screen box."""
    if stand:
        c.fill([(x + w * .3, y + h), (x + w * .7, y + h), (x + w * .78, y + h + 1.6), (x + w * .22, y + h + 1.6)], *BEIGE_SIDE)
    c.shadow([(x, y), (x + w + d, y - d), (x + w + d, y + h - d), (x + w, y + h), (x, y + h)], 1.0, 1.2, 1.0, 70)
    c.fill([(x, y), (x + d, y - d), (x + w + d, y - d), (x + w, y)], *BEIGE_TOP)
    c.fill([(x + w, y), (x + w + d, y - d), (x + w + d, y + h - d), (x + w, y + h)], *BEIGE_SIDE)
    c.fill([(x, y), (x + w, y), (x + w, y + h), (x, y + h)], *BEIGE)
    sx0, sy0, sx1, sy1 = x + 1.3, y + 1.2, x + w - 1.3, y + h - 2.2
    if screen == "blue":
        c.fill([(sx0, sy0), (sx1, sy0), (sx1, sy1), (sx0, sy1)], (58, 110, 215, 255), (16, 48, 140, 255), ow=.4)
    elif screen == "teal":
        c.fill([(sx0, sy0), (sx1, sy0), (sx1, sy1), (sx0, sy1)], (40, 150, 160, 255), (8, 90, 110, 255), ow=.4)
    c.fill([(sx0 + .3, sy0 + .3), (sx0 + (sx1 - sx0) * .55, sy0 + .3), (sx0 + .3, sy0 + (sy1 - sy0) * .6)], (255, 255, 255, 60), outline=False)
    c.rect((x + w - 2.6, y + h - 1.5, x + w - 1.4, y + h - .9), (60, 170, 60, 255))     # power light
    return sx0, sy0, sx1, sy1


def cd(c, box, tilt=None):
    x0, y0, x1, y1 = box
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2; rx, ry = (x1 - x0) / 2, (y1 - y0) / 2
    c.ellipse(box, (250, 252, 255, 255), (165, 175, 195, 255), hole=(cx - rx * .2, cy - ry * .2, cx + rx * .2, cy + ry * .2))
    # rainbow sheen bands
    sheen = Image.new("RGBA", c.im.size, (0, 0, 0, 0)); d = ImageDraw.Draw(sheen); b = [v * c.u for v in box]
    for k, col in enumerate([(255, 110, 150, 85), (255, 215, 110, 85), (110, 225, 150, 85), (110, 160, 255, 85)]):
        d.pieslice(b, 205 + k * 12, 217 + k * 12, fill=col)
        d.pieslice(b, 25 + k * 12, 37 + k * 12, fill=col)
    m = Image.new("L", c.im.size, 0); md = ImageDraw.Draw(m); md.ellipse(b, fill=255); md.ellipse([(cx - rx * .34) * c.u, (cy - ry * .34) * c.u, (cx + rx * .34) * c.u, (cy + ry * .34) * c.u], fill=0)
    c.im.alpha_composite(Image.composite(sheen, Image.new("RGBA", c.im.size, (0, 0, 0, 0)), m))
    ImageDraw.Draw(c.im).ellipse(b, outline=OUTL, width=max(1, int(c.u * .5)))


def box3d(c, x, y, w, h, d, front, side, top, art=True):
    c.shadow([(x, y), (x + d, y - d), (x + w + d, y - d), (x + w + d, y + h - d), (x + w, y + h), (x, y + h)], 1.3, 1.3, 1.1, 90)
    c.fill([(x, y), (x + d, y - d * .8), (x + w + d, y - d * .8), (x + w, y)], *top)
    c.fill([(x + w, y), (x + w + d, y - d * .8), (x + w + d, y + h - d * .8), (x + w, y + h)], *side)
    c.fill([(x, y), (x + w, y), (x + w, y + h), (x, y + h)], *front)
    if art:   # classic box art: swoosh band + a little "disc" emblem
        c.fill([(x, y + h * .55), (x + w, y + h * .32), (x + w, y + h * .5), (x, y + h * .73)], (255, 255, 255, 200), (255, 255, 255, 120), outline=False)
        c.fill([(x, y + h * .78), (x + w, y + h * .6), (x + w, y + h * .68), (x, y + h * .86)], (255, 205, 60, 230), (255, 160, 30, 230), outline=False)
        c.ellipse((x + w * .2, y + h * .1, x + w * .2 + w * .32, y + h * .1 + w * .32), (255, 255, 255, 255), (200, 215, 235, 255), ow=.35)
    c.fill([(x + .4, y + .4), (x + w * .45, y + .4), (x + .4, y + h * .45)], (255, 255, 255, 70), outline=False)   # shrink-wrap shine
    ImageDraw.Draw(c.im).line(c.P([(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)]), fill=OUTL, width=max(1, int(c.u * .55)))


def tower(c, x, y, w, h, d=2.2):
    c.shadow([(x, y), (x + d, y - d), (x + w + d, y - d), (x + w + d, y + h - d), (x + w, y + h), (x, y + h)], 1.2, 1.2, 1.0, 80)
    c.fill([(x, y), (x + d, y - d), (x + w + d, y - d), (x + w, y)], *BEIGE_TOP)
    c.fill([(x + w, y), (x + w + d, y - d), (x + w + d, y + h - d), (x + w, y + h)], *BEIGE_SIDE)
    c.fill([(x, y), (x + w, y), (x + w, y + h), (x, y + h)], *BEIGE)
    for k in range(2):       # drive bays
        yy = y + 1.4 + k * 2.6
        c.fill([(x + .9, yy), (x + w - .9, yy), (x + w - .9, yy + 1.8), (x + .9, yy + 1.8)], (220, 212, 186, 255), (190, 180, 150, 255), ow=.35)
    c.rect((x + .9, y + h - 2.2, x + 2.1, y + h - 1.6), (60, 170, 60, 255))
    return x + .9, y + 1.4, x + w - .9, y + 3.2      # cd drive slot


def window(c, box, title=(20, 70, 200, 255)):
    x0, y0, x1, y1 = box
    c.fill([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], (245, 245, 240, 255), (215, 215, 205, 255), ow=.35)
    c.fill([(x0, y0), (x1, y0), (x1, y0 + (y1 - y0) * .22), (x0, y0 + (y1 - y0) * .22)], (60, 120, 235, 255), (20, 70, 200, 255), ow=.35)


def arrow_down(c, cx, top, w, h, c1=(120, 220, 90, 255), c2=(30, 135, 25, 255)):
    pts = [(cx - w * .28, top), (cx + w * .28, top), (cx + w * .28, top + h * .5), (cx + w * .5, top + h * .5), (cx, top + h), (cx - w * .5, top + h * .5), (cx - w * .28, top + h * .5)]
    c.fill(pts, c1, c2)


def cursor(c, x, y, s=1.0):
    pts = [(0, 0), (0, 11), (2.6, 8.6), (4.4, 12.6), (6.2, 11.8), (4.4, 7.9), (7.8, 7.9)]
    pts = [(x + px * s, y + py * s) for px, py in pts]
    c.shadow(pts, .8, .9, .5, 90)
    c.fill(pts, (255, 255, 255, 255), outline=True, ow=.5)


def briefcase(c, x, y, w, h, d=1.6):
    c.shadow([(x, y), (x + w + d, y - d), (x + w + d, y + h - d), (x + w, y + h), (x, y + h)], 1.2, 1.2, 1.0, 90)
    c.fill([(x, y), (x + d, y - d * .8), (x + w + d, y - d * .8), (x + w, y)], (196, 128, 66, 255), (170, 104, 48, 255))
    c.fill([(x + w, y), (x + w + d, y - d * .8), (x + w + d, y + h - d * .8), (x + w, y + h)], (150, 88, 40, 255), (112, 62, 26, 255))
    c.fill([(x, y), (x + w, y), (x + w, y + h), (x, y + h)], (186, 116, 56, 255), (128, 72, 30, 255))
    hx0, hx1, hy = x + w * .34 + d * .45, x + w * .66 + d * .45, y - d * .4          # handle, on top of the lid
    c.fill([(hx0, hy - 2.6), (hx1, hy - 2.6), (hx1, hy), (hx1 - 1.1, hy), (hx1 - 1.1, hy - 1.5), (hx0 + 1.1, hy - 1.5), (hx0 + 1.1, hy), (hx0, hy)], (120, 72, 34, 255), (80, 46, 20, 255))
    c.line([(x, y + h * .36), (x + w, y + h * .36)], (90, 52, 22, 255), .5)
    for cx in (x + w * .22, x + w * .78):
        c.fill([(cx - .8, y + h * .26), (cx + .8, y + h * .26), (cx + .8, y + h * .5), (cx - .8, y + h * .5)], (250, 220, 120, 255), (200, 150, 40, 255), ow=.35)
    c.fill([(x + .5, y + .5), (x + w * .5, y + .5), (x + .5, y + h * .3)], (255, 255, 255, 50), outline=False)


# ---------- setup options ----------
def setup_A(n):   # software box + CD + monitor (classic setup.exe)
    c = Canvas(n); small = n <= 24
    if not small:
        monitor(c, 2.2, 4.5, 14, 11)
    box3d(c, 12.5 if not small else 9, 12 if not small else 8, 12 if not small else 15, 17 if not small else 21, 3.5 if not small else 4,
          ((60, 120, 220, 255), (20, 60, 160, 255)), ((30, 80, 180, 255), (12, 40, 120, 255)), ((150, 190, 245, 255), (90, 140, 225, 255)), art=True)
    cd(c, (1.5, 18.5, 14, 30) if not small else (1, 17, 14, 30))
    return c.out()


def setup_B(n):   # beige PC tower + monitor, CD going into the drive, green arrow
    c = Canvas(n); small = n <= 24
    if not small:
        sx0, sy0, sx1, sy1 = monitor(c, 1.5, 6, 15, 12)
        arrow_down(c, (sx0 + sx1) / 2, sy0 + .8, 6, (sy1 - sy0) - 1.6)
    slot = tower(c, 18 if not small else 10, 9 if not small else 5, 9 if not small else 14, 20 if not small else 25)
    cd(c, (15.5, 1.5, 28, 11) if not small else (5, 0.5, 23, 13))
    return c.out()


def setup_C(n):   # monitor with an install wizard + progress bar, CD in front
    c = Canvas(n); small = n <= 24
    sx0, sy0, sx1, sy1 = monitor(c, 1.5, 4, 25, 19) if not small else monitor(c, 0.5, 2.5, 28, 22, d=1.6)
    window(c, (sx0 + 1.5, sy0 + 1.3, sx1 - 1.5, sy1 - 1.2))
    bx0, by, bx1 = sx0 + 3, sy1 - 4.2, sx1 - 3
    c.fill([(bx0, by), (bx1, by), (bx1, by + 1.8), (bx0, by + 1.8)], (255, 255, 255, 255), ow=.35)
    k = 0; seg = (bx1 - bx0 - .6) / 7
    while k < 5:
        c.fill([(bx0 + .3 + k * seg + .1, by + .3), (bx0 + .3 + (k + 1) * seg - .2, by + .3), (bx0 + .3 + (k + 1) * seg - .2, by + 1.5), (bx0 + .3 + k * seg + .1, by + 1.5)], (110, 215, 90, 255), (30, 140, 30, 255), outline=False); k += 1
    if not small:
        cd(c, (17, 19, 31, 31))
    return c.out()


# ---------- start options ----------
def start_A(n):   # monitor with a job page + mouse arrow clicking "apply"
    c = Canvas(n); small = n <= 24
    sx0, sy0, sx1, sy1 = monitor(c, 1.5, 4, 25, 19) if not small else monitor(c, 0.5, 2.5, 28, 22, d=1.6)
    window(c, (sx0 + 1.3, sy0 + 1.1, sx1 - 1.3, sy1 - 1.0))
    for i in range(3):
        yy = sy0 + 4.6 + i * 2.0
        c.fill([(sx0 + 3, yy), (sx1 - 7 - i * 2, yy), (sx1 - 7 - i * 2, yy + .8), (sx0 + 3, yy + .8)], (150, 160, 175, 255), outline=False)
    bx0, by0 = sx1 - 9.5, sy1 - 4.6
    c.fill([(bx0, by0), (sx1 - 3, by0), (sx1 - 3, by0 + 2.4), (bx0, by0 + 2.4)], (120, 220, 90, 255), (30, 140, 30, 255), ow=.4)
    cursor(c, sx1 - 6.5 if not small else sx1 - 7, by0 + 1.0, 1.05 if not small else 1.3)
    return c.out()


def start_B(n):   # classic briefcase + mouse arrow
    c = Canvas(n); small = n <= 24
    briefcase(c, 2.5, 11, 21, 15 if not small else 17, 2.4)
    cursor(c, 17.5 if not small else 16, 14.5 if not small else 12, 1.2 if not small else 1.45)
    return c.out()


def start_C(n):   # monitor + briefcase in front
    c = Canvas(n); small = n <= 24
    if not small:
        sx0, sy0, sx1, sy1 = monitor(c, 1.5, 3.5, 21, 16)
        window(c, (sx0 + 1.2, sy0 + 1.0, sx1 - 1.2, sy1 - .9))
        for i in range(3):
            yy = sy0 + 4.2 + i * 1.8
            c.fill([(sx0 + 2.6, yy), (sx1 - 4 - i * 2.4, yy), (sx1 - 4 - i * 2.4, yy + .7), (sx0 + 2.6, yy + .7)], (150, 160, 175, 255), outline=False)
        briefcase(c, 12.5, 19.5, 14.5, 10, 2.0)
    else:
        briefcase(c, 2.5, 11, 23, 17, 2.4)
    return c.out()


def write_ico(path, images):
    blobs = []
    for im in images:
        b = io.BytesIO(); im.save(b, "PNG"); blobs.append(b.getvalue())
    off = 6 + 16 * len(images); hdr = struct.pack("<HHH", 0, 1, len(images))
    for im, blob in zip(images, blobs):
        w, h = im.size; hdr += struct.pack("<BBBBHHII", w % 256, h % 256, 0, 0, 1, 32, len(blob), off); off += len(blob)
    open(path, "wb").write(hdr + b"".join(blobs))


SIZES = [256, 128, 64, 48, 32, 24, 16]
OPTIONS = {"setup_A": setup_A, "setup_B": setup_B, "setup_C": setup_C, "start_A": start_A, "start_B": start_B, "start_C": start_C}

if __name__ == "__main__":
    out = sys.argv[1]
    for name, fn in OPTIONS.items():
        imgs = [fn(n) for n in SIZES]
        write_ico(f"{out}/{name}.ico", imgs)
        sheet = Image.new("RGBA", (sum(SIZES[1:]) + 20 * 6 + 270, 270), (236, 233, 216, 255))
        x = 10
        for im in imgs:
            sheet.alpha_composite(im, (x, 262 - im.size[1])); x += im.size[0] + 20
        sheet.save(f"{out}/{name}.png")
    print("ok")
