#!/usr/bin/env python3
"""Hand-written vector brand assets for WaypointMU (geometry is written here, not generated).

Outputs into ../brand/: beacon.svg, beacon-compact.svg, wordmark.svg, wordmark-stacked.svg,
status-*.svg, loader.svg, appicon-a/b/c.svg, and wordmark-paths.ts (glyph outlines for React).
"""
import math, os, json
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

HERE = os.path.dirname(os.path.abspath(__file__))
# BRAND_OUT: where the files go; BRAND_FONTS: a folder with Orbitron-700.ttf and Orbitron-500.ttf, static
# instances of Orbitron[wght].ttf (SIL OFL 1.1, from the Google Fonts repository), made with
# fontTools.varLib.instancer. Needs fontTools.
OUT = os.environ.get("BRAND_OUT", os.path.join(HERE, "out"))
FONTS = os.environ.get("BRAND_FONTS", os.path.join(HERE, "fonts"))
os.makedirs(OUT, exist_ok=True)

NAVY0, NAVY1 = "#0B1020", "#121A33"
CYAN, TEAL = "#2EE6D6", "#19A7CE"
AMBER = "#FFB547"
LAV, PEACH = "#B9A7FF", "#FFB59A"
ROUTE = "#6F8DA8"


def f(x):
    return f"{x:.2f}".rstrip("0").rstrip(".")


def arc(cx, cy, r, a0, a1):
    """SVG arc from angle a0 to a1 (degrees, 0 = +x, clockwise in screen space)."""
    x0, y0 = cx + r * math.cos(math.radians(a0)), cy + r * math.sin(math.radians(a0))
    x1, y1 = cx + r * math.cos(math.radians(a1)), cy + r * math.sin(math.radians(a1))
    large = 1 if (a1 - a0) % 360 > 180 else 0
    return f"M{f(x0)} {f(y0)}A{f(r)} {f(r)} 0 {large} 1 {f(x1)} {f(y1)}"


# --- the beacon in a 64 x 64 box ------------------------------------------------------------
# diamond centre (28,40), half-diagonal 14; the outline is open across its top corner;
# arcs centred on the top corner (28,26); the route runs y = 64 - x behind it.
DC, DH = (28.0, 40.0), 14.0
GAP = 4.2  # distance along each upper edge, from the top corner, left open


def diamond_path(cx, cy, h, gap):
    t = (cx, cy - h)
    l, b, r = (cx - h, cy), (cx, cy + h), (cx + h, cy)
    k = gap / math.hypot(h, h)
    p0 = (t[0] + (l[0] - t[0]) * k, t[1] + (l[1] - t[1]) * k)
    p1 = (t[0] + (r[0] - t[0]) * k, t[1] + (r[1] - t[1]) * k)
    return f"M{f(p0[0])} {f(p0[1])}L{f(l[0])} {f(l[1])}L{f(b[0])} {f(b[1])}L{f(r[0])} {f(r[1])}L{f(p1[0])} {f(p1[1])}"


def defs(uid):
    return f"""<defs>
  <linearGradient id="{uid}-beam" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--brand-beacon-a, {CYAN})"/><stop offset="1" stop-color="var(--brand-beacon-b, {TEAL})"/></linearGradient>
  <radialGradient id="{uid}-glow"><stop offset="0" stop-color="var(--brand-core, {AMBER})" stop-opacity=".55"/><stop offset="1" stop-color="var(--brand-core, {AMBER})" stop-opacity="0"/></radialGradient>
</defs>"""


def beacon_body(uid, arcs=(6, 11, 16), route=True, sw=4.0, core=4.2):
    cx, cy = DC
    top = (cx, cy - DH)
    parts = []
    if route:
        # two dotted pieces outside the diamond, then the ringed planet
        parts.append(
            f'<g class="bm-route" stroke="var(--brand-route, {ROUTE})" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="0 5" fill="none">'
            f'<path d="M5 59L16.5 47.5"/><path d="M38 26L48.5 15.5"/></g>'
        )
        px, py = 53.5, 10.5
        parts.append(
            f'<g class="bm-planet" fill="none" stroke="var(--brand-route, {ROUTE})" stroke-width="1.2" transform="rotate(-28 {px} {py})">'
            f'<path d="M{px - 6} {py}A6 1.7 0 0 1 {px + 6} {py}" opacity=".5"/>'
            f'<circle cx="{px}" cy="{py}" r="2.7" fill="var(--brand-route, {ROUTE})" stroke="none"/>'
            f'<path d="M{px - 6} {py}A6 1.7 0 0 0 {px + 6} {py}"/></g>'
        )
    if arcs:
        ap = "".join(arc(top[0], top[1], r, -135, -45) for r in arcs)
        parts.append(f'<path class="bm-arcs" d="{ap}" fill="none" stroke="url(#{uid}-beam)" stroke-width="{f(sw * 0.82)}" stroke-linecap="round"/>')
    parts.append(f'<circle class="bm-glow" cx="{f(cx)}" cy="{f(cy)}" r="{f(core * 2.6)}" fill="url(#{uid}-glow)"/>')
    parts.append(
        f'<path class="bm-diamond" d="{diamond_path(cx, cy, DH, GAP)}" fill="none" stroke="url(#{uid}-beam)" stroke-width="{f(sw)}" stroke-linecap="round" stroke-linejoin="round"/>'
    )
    parts.append(f'<circle class="bm-core" cx="{f(cx)}" cy="{f(cy)}" r="{f(core)}" fill="var(--brand-core, {AMBER})"/>')
    return "\n".join(parts)


def svg(w, h, body, extra="", title=None):
    t = f"<title>{title}</title>" if title else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {f(w)} {f(h)}" width="{f(w)}" height="{f(h)}"{extra}>{t}\n{body}\n</svg>\n'


def varstyle(text):
    """CSS variables only work in style, not in presentation attributes: move them there."""
    import re

    def tag(m):
        t = m.group(0)
        props = re.findall(r'\s(fill|stroke|stop-color)="(var\([^"]*\))"', t)
        if not props:
            return t
        t = re.sub(r'\s(fill|stroke|stop-color)="var\([^"]*\)"', "", t)
        style = ";".join(f"{k}:{v}" for k, v in props)
        return re.sub(r"(/?>)$", f' style="{style}"\\1', t)

    return re.sub(r"<[a-zA-Z][^<>]*?/?>", tag, text)


def write(name, text):
    with open(os.path.join(OUT, name), "w") as fh:
        fh.write(varstyle(text))


write("beacon.svg", svg(64, 64, defs("bm") + beacon_body("bm"), title="WaypointMU"))

# compact (16 to 32 px): no route, no arcs; a heavier stroke and a larger core, in a 16 box
COMPACT = (
    '<defs><linearGradient id="bc-beam" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--brand-beacon-a, #2EE6D6)"/>'
    '<stop offset="1" stop-color="var(--brand-beacon-b, #19A7CE)"/></linearGradient></defs>'
    f'<path class="bm-diamond" d="{diamond_path(8, 8.6, 6.1, 2.0)}" fill="none" stroke="url(#bc-beam)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
    f'<circle class="bm-core" cx="8" cy="8.6" r="2.1" fill="var(--brand-core, {AMBER})"/>'
)
write("beacon-compact.svg", svg(16, 16, COMPACT, title="WaypointMU"))

# --- status glyphs (16 box) -----------------------------------------------------------------
STATUS = {
    # online: the amber core, lit, with its halo
    "connected": f'<circle cx="8" cy="8" r="6.5" fill="var(--brand-core, {AMBER})" opacity=".22"/><circle cx="8" cy="8" r="4" fill="var(--brand-core, {AMBER})"/>',
    # idle: the core, dimmed
    "idle": f'<circle cx="8" cy="8" r="4" fill="var(--brand-core, {AMBER})" opacity=".45"/>',
    # detached: the diamond outline, no core, grey
    "detached": f'<path d="M8 2.2L13.8 8L8 13.8L2.2 8Z" fill="none" stroke="var(--brand-muted, #8A93A6)" stroke-width="1.6" stroke-linejoin="round"/>',
    # unreachable: the outline broken across its right corner, a dim ember inside
    "unreachable": f'<path d="M10.4 4.6L8 2.2L2.2 8L8 13.8L10.4 11.4" fill="none" stroke="var(--brand-alert, #FF6B6B)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
    f'<path d="M12.6 6.2l1.6-1.6M12.6 9.8l1.6 1.6" stroke="var(--brand-alert, #FF6B6B)" stroke-width="1.4" stroke-linecap="round"/>'
    f'<circle cx="8" cy="8" r="1.7" fill="var(--brand-alert, #FF6B6B)" opacity=".7"/>',
}
for k, v in STATUS.items():
    write(f"status-{k}.svg", svg(16, 16, v, title=k))

# --- loading: arcs pulse out of the beacon's gap (CSS inside the SVG, reduced motion honoured)
LOADER_ARCS = "".join(
    f'<path class="ld-arc ld-{i}" d="{arc(28, 26, r, -135, -45)}"/>' for i, r in enumerate((6, 11, 16))
)
LOADER = f"""<style>
.ld-arc{{fill:none;stroke:url(#ld-beam);stroke-width:3.3;stroke-linecap:round;opacity:.15;animation:ld 1.5s ease-out infinite}}
.ld-1{{animation-delay:.25s}}.ld-2{{animation-delay:.5s}}
.ld-core{{animation:ldc 1.5s ease-in-out infinite}}
@keyframes ld{{0%{{opacity:.12}}30%{{opacity:1}}100%{{opacity:.12}}}}
@keyframes ldc{{0%,100%{{opacity:.75}}50%{{opacity:1}}}}
@media (prefers-reduced-motion: reduce){{.ld-arc,.ld-core{{animation:none;opacity:.8}}}}
</style>
{defs("ld").replace("bm-", "ld-")}
<path d="{diamond_path(28, 40, 14, GAP)}" fill="none" stroke="url(#ld-beam)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="28" cy="40" r="10.9" fill="url(#ld-glow)"/>
<circle class="ld-core" cx="28" cy="40" r="4.2" fill="var(--brand-core, {AMBER})"/>
{LOADER_ARCS}"""
write("loader.svg", svg(56, 58, LOADER, title="Loading"))

# --- wordmark: Orbitron Bold glyph outlines; the O carries the beacon's core and arcs -------
def glyphs(fontfile, text, size, tracking):
    font = TTFont(fontfile)
    gs = font.getGlyphSet()
    cmap = font.getBestCmap()
    upm = font["head"].unitsPerEm
    s = size / upm
    x = 0.0
    out = []
    for ch in text:
        if ch == " ":
            x += font["hmtx"]["space"][0] * s + tracking
            continue
        gn = cmap[ord(ch)]
        pen = SVGPathPen(gs)
        tp = TransformPen(pen, (s, 0, 0, -s, x, size * 0.8))
        gs[gn].draw(tp)
        adv = font["hmtx"][gn][0] * s
        bounds = None
        out.append({"ch": ch, "x": x, "adv": adv, "d": pen.getCommands()})
        x += adv + tracking
    return out, x - tracking


def round_path(d):
    import re
    return re.sub(r"-?\d+\.\d+", lambda m: f(float(m.group())), d)


W, W_END = glyphs(os.path.join(FONTS, "Orbitron-700.ttf"), "WAYPOINT", 40, 4.0)
SUB, SUB_END = glyphs(os.path.join(FONTS, "Orbitron-500.ttf"), "MU CLIENT", 15, 6.0)
o = next(g for g in W if g["ch"] == "O")
ocx = o["x"] + o["adv"] / 2
ocy = 32 * 0.5 + 0.8  # Orbitron caps are 0.72 em; for size 40 baseline 32, cap height ~28.8
cap_top = 32 - 40 * 0.72
ocy = cap_top + (40 * 0.72) / 2
letters = round_path("".join(g["d"] for g in W if g["ch"] != "O"))
opath = round_path(o["d"])
sub_off = (W_END - SUB_END) / 2
sub = round_path("".join(g["d"] for g in SUB))

O_ARCS = "".join(arc(ocx, cap_top - 1.0, r, -130, -50) for r in (4.5, 8.5))
wordmark_body = f"""<defs><linearGradient id="wm-beam" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--brand-beacon-a, {CYAN})"/><stop offset="1" stop-color="var(--brand-beacon-b, {TEAL})"/></linearGradient>
<radialGradient id="wm-glow"><stop offset="0" stop-color="var(--brand-core, {AMBER})" stop-opacity=".6"/><stop offset="1" stop-color="var(--brand-core, {AMBER})" stop-opacity="0"/></radialGradient></defs>
<g transform="translate(0 12)">
<path class="wm-letters" d="{letters}" fill="var(--brand-text, #EAF2FF)"/>
<path class="wm-o" d="{opath}" fill="url(#wm-beam)"/>
<path class="wm-arcs" d="{O_ARCS}" fill="none" stroke="url(#wm-beam)" stroke-width="2.6" stroke-linecap="round"/>
<circle cx="{f(ocx)}" cy="{f(ocy)}" r="8" fill="url(#wm-glow)"/>
<circle class="wm-core" cx="{f(ocx)}" cy="{f(ocy)}" r="3.6" fill="var(--brand-core, {AMBER})"/>
</g>"""
write("wordmark.svg", svg(W_END, 46, wordmark_body, title="WaypointMU"))
stacked_body = wordmark_body + f'\n<g transform="translate({f(sub_off)} 50)"><path class="wm-sub" d="{sub}" fill="var(--brand-text-dim, #9FB3CC)"/></g>'
write("wordmark-stacked.svg", svg(W_END, 70, stacked_body, title="WaypointMU Client"))

# a TS module with the same geometry, for inline (theme-aware) use in React
ts = {
    "width": round(W_END, 2),
    "letters": letters,
    "o": opath,
    "oArcs": O_ARCS,
    "ocx": round(ocx, 2),
    "ocy": round(ocy, 2),
    "sub": sub,
    "subX": round(sub_off, 2),
    "diamond": diamond_path(DC[0], DC[1], DH, GAP),
    "arcs": [arc(DC[0], DC[1] - DH, r, -135, -45) for r in (6, 11, 16)],
    "compactDiamond": diamond_path(8, 8.6, 6.1, 2.0),
}
with open(os.path.join(OUT, "geometry.ts"), "w") as fh:
    fh.write(
        "// Generated by the brand builder (ASSETS.md): the beacon's and the wordmark's outlines. The wordmark's\n"
        "// letters are Orbitron (SIL Open Font License 1.1) converted to paths; no font file ships.\n"
    )
    for k, v in ts.items():
        fh.write(f"export const {k} = {json.dumps(v)};\n")

# --- app icons (1024 master; the macOS grid: an 824 body inset 100, radius 185) --------------
def stars(seed, n, box=(140, 140, 884, 884)):
    import random
    rnd = random.Random(seed)
    out = []
    for _ in range(n):
        x, y = rnd.uniform(box[0], box[2]), rnd.uniform(box[1], box[3])
        r = rnd.choice([1.4, 1.8, 2.2, 2.8])
        o = rnd.uniform(0.25, 0.7)
        out.append(f'<circle cx="{f(x)}" cy="{f(y)}" r="{r}" fill="#DDE8FF" opacity="{f(o)}"/>')
    return "".join(out)


def icon(variant):
    body = [
        f"""<defs>
<linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="#1A2547"/><stop offset=".55" stop-color="{NAVY1}"/><stop offset="1" stop-color="{NAVY0}"/></linearGradient>
<radialGradient id="deflector" cx=".45" cy=".58" r=".55"><stop offset="0" stop-color="#2F7BFF" stop-opacity=".28"/><stop offset="1" stop-color="#2F7BFF" stop-opacity="0"/></radialGradient>
<linearGradient id="rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".22"/><stop offset="1" stop-color="#FFFFFF" stop-opacity=".03"/></linearGradient>
<filter id="shadow" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity=".45"/></filter>
<filter id="soft" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="28"/></filter>
<clipPath id="sq"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath>
</defs>""",
        '<rect x="100" y="100" width="824" height="824" rx="185" fill="url(#bg)" filter="url(#shadow)"/>',
        '<g clip-path="url(#sq)">',
        '<rect x="100" y="100" width="824" height="824" fill="url(#deflector)"/>',
        stars(7 if variant != "c" else 11, 26),
    ]
    if variant == "c":
        # sensor rings and a sweep wedge behind the beacon, faint warp streaks
        body.append('<g fill="none" stroke="#2EE6D6" stroke-opacity=".10" stroke-width="3">' + "".join(
            f'<circle cx="512" cy="560" r="{r}"/>' for r in (150, 240, 330)) + "</g>")
        body.append('<path d="M512 560L512 230A330 330 0 0 1 790 383Z" fill="#2EE6D6" opacity=".07"/>')
        body.append('<g stroke="#9FD8FF" stroke-linecap="round" opacity=".18">'
                    '<path d="M150 300h170" stroke-width="3"/><path d="M180 760h120" stroke-width="2"/><path d="M700 820h150" stroke-width="3"/><path d="M760 250h90" stroke-width="2"/></g>')
    if variant == "b":
        # an elbowed console frame hugging the top-left corner, rounded bar ends (lavender and peach)
        body.append(
            f'<g fill="none" stroke-linecap="round">'
            f'<path d="M196 610V300a96 96 0 0 1 96-96H690" stroke="{LAV}" stroke-width="30" opacity=".9"/>'
            f'<path d="M750 204H818" stroke="{PEACH}" stroke-width="30" opacity=".9"/>'
            f'<path d="M196 668V720" stroke="{PEACH}" stroke-width="30" opacity=".9"/>'
            f'<path d="M244 600V318a64 64 0 0 1 64-64H800" stroke="{PEACH}" stroke-width="6" opacity=".55"/>'
            "</g>"
        )
    body.append("</g>")
    body.append('<rect x="101.5" y="101.5" width="821" height="821" rx="184" fill="none" stroke="url(#rim)" stroke-width="3"/>')
    # the beacon, scaled from its 64 box: centre it optically in the body
    s = 9.6 if variant != "c" else 9.0
    tx = 512 - 30 * s
    ty = 520 - 34 * s
    glow = f'<circle cx="{f(tx + 28 * s)}" cy="{f(ty + 40 * s)}" r="62" fill="{AMBER}" opacity=".45" filter="url(#soft)"/>'
    body.append(glow)
    body.append(f'<g transform="translate({f(tx)} {f(ty)}) scale({s})">' + beacon_body("ic") + "</g>")
    head = defs("ic").replace("var(--brand-beacon-a, #2EE6D6)", CYAN).replace("var(--brand-beacon-b, #19A7CE)", TEAL).replace(
        "var(--brand-core, #FFB547)", AMBER)
    text = "\n".join(body).replace("var(--brand-route, #6F8DA8)", "#7FA3C4").replace("var(--brand-core, #FFB547)", AMBER)
    return svg(1024, 1024, head + "\n" + text)


for v in "abc":
    write(f"appicon-{v}.svg", icon(v))

# hero overlay: the beacon alone at 512, for compositing onto generated art
write("beacon-512.svg", svg(512, 512, f'<g transform="scale(8)">{defs("bx")}{beacon_body("bx")}</g>'.replace(
    "var(--brand-beacon-a, #2EE6D6)", CYAN).replace("var(--brand-beacon-b, #19A7CE)", TEAL).replace(
    "var(--brand-core, #FFB547)", AMBER).replace("var(--brand-route, #6F8DA8)", "#7FA3C4")))
print(sorted(os.listdir(OUT)))

# the beacon without route, for the hero's empty disc
write("beacon-noroute-576.svg", svg(576, 576, f'<circle cx="252" cy="360" r="120" fill="{AMBER}" opacity=".18" filter="url(#bxs)"/><g transform="scale(9)">{defs("bx")}{beacon_body("bx", route=False)}</g>'.replace(
    "var(--brand-beacon-a, #2EE6D6)", CYAN).replace("var(--brand-beacon-b, #19A7CE)", TEAL).replace(
    "var(--brand-core, #FFB547)", AMBER).replace("<circle", '<defs><filter id="bxs" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation="40"/></filter></defs><circle', 1)))

# small-size app icon (16 to 32 px): a fuller square, the compact beacon only
SMALL = f"""<defs><linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="#1A2547"/><stop offset="1" stop-color="{NAVY0}"/></linearGradient>
<linearGradient id="bc-beam" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{CYAN}"/><stop offset="1" stop-color="{TEAL}"/></linearGradient></defs>
<rect x="1" y="1" width="30" height="30" rx="7" fill="url(#bg)"/>
<g transform="translate(2.4 1.6) scale(1.7)"><path d="{diamond_path(8, 8.6, 6.1, 2.0)}" fill="none" stroke="url(#bc-beam)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="8" cy="8.6" r="2.3" fill="{AMBER}"/></g>"""
write("appicon-small.svg", svg(32, 32, SMALL))
