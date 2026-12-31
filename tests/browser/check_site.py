"""The built site in a real browser: what static checks cannot see.

    python3 tests/browser/check_site.py _site SHOTS_DIR

  - every page loads with no console error and no failed request;
  - no page scrolls sideways on a 360 px phone, in either theme;
  - the theme switch cycles auto -> light -> dark and is remembered;
  - search opens with "/", finds a name, and Enter goes to it;
  - what moves (assets/js/effects.js): the trail lights and goes out, a button
    leans and comes back, selected text is marked and is what is copied -- and
    none of it moves on a phone or with "reduce motion";
  - screenshots of the key pages, desktop and phone, light and dark, for a
    person to look at -- which is how layout bugs are actually found.

Exit 1 with every failure listed, 0 when the site holds.
"""

import functools
import http.server
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

KEY_PAGES = ["index.html", "manual/core/scenes.html", "reference/classes/rmp-Camera.html",
             "reference/namespaces/rmp-ui.html", "getting-started/index.html"]


def png_ratio(data: bytes) -> float:
    """The fraction of pixels that differ from the most common colour, read
    from a PNG with nothing but zlib: what says a frame was drawn."""
    import struct
    import zlib
    pos = 8
    width = height = 0
    idat = b""
    channels = 4
    while pos < len(data):
        length, kind = struct.unpack(">I4s", data[pos:pos + 8])
        chunk = data[pos + 8:pos + 8 + length]
        if kind == b"IHDR":
            width, height, depth, colour = struct.unpack(">IIBB", chunk[:10])
            channels = {2: 3, 6: 4, 0: 1, 4: 2}[colour]
        elif kind == b"IDAT":
            idat += chunk
        pos += 12 + length
    raw = zlib.decompress(idat)
    stride = width * channels
    rows = []
    prev = bytearray(stride)
    i = 0
    for _ in range(height):
        f = raw[i]
        line = bytearray(raw[i + 1:i + 1 + stride])
        i += 1 + stride
        for x in range(stride):
            a = line[x - channels] if x >= channels else 0
            b = prev[x]
            c = prev[x - channels] if x >= channels else 0
            if f == 1:
                line[x] = (line[x] + a) & 255
            elif f == 2:
                line[x] = (line[x] + b) & 255
            elif f == 3:
                line[x] = (line[x] + (a + b) // 2) & 255
            elif f == 4:
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        rows.append(bytes(line))
        prev = line
    counts = {}
    for row in rows:
        for x in range(0, stride, channels):
            px = row[x:x + 3]
            counts[px] = counts.get(px, 0) + 1
    total = width * height
    return 1 - max(counts.values()) / total if total else 0.0


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


MARKS = "(document.querySelector('.selection-marks path').getAttribute('d') || '')"
LIT = """(() => { const c = document.querySelector('.trail'); if (!c) return false;
  return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(v => v); })()"""
# From the second letter of a paragraph to the first words of the one after the code.
SELECT = """(() => { const p = document.querySelectorAll('.prose p'), r = document.createRange();
  r.setStart(p[1].firstChild, 1); r.setEnd(p[2].firstChild, 8);
  getSelection().removeAllRanges(); getSelection().addRange(r); return r.toString(); })()"""


def effects(browser, base: str, shots: Path) -> list:
    """What is wrong with the trail, the buttons that lean and the marks of selected text."""
    out = []
    url = f"{base}manual/core/scenes.html"

    def wiggle(page):
        for x in range(300, 700, 25):
            page.mouse.move(x, 300 + x % 90)

    def lean(page):
        """How far the search button goes with the mouse at its corner, and once it left."""
        button = page.locator(".search-open")
        at = button.bounding_box()
        page.mouse.move(at["x"] + at["width"] - 3, at["y"] + at["height"] - 3)
        page.wait_for_timeout(400)
        there = button.bounding_box()["x"] - at["x"]
        page.mouse.move(400, 500)
        page.wait_for_timeout(900)
        return there, button.bounding_box()["x"] - at["x"]

    ctx = browser.new_context(viewport={"width": 1366, "height": 900})
    page = ctx.new_page()
    page.goto(url)
    wiggle(page)
    page.wait_for_timeout(40)
    if not page.evaluate(LIT):
        out.append("the mouse moved and no pixel of the trail is lit")
    page.wait_for_timeout(1000)
    if page.evaluate(LIT):
        out.append("the trail is still lit a second after the mouse stopped")
    there, back = lean(page)
    if not 1 < there < 10 or abs(back) > 0.5:
        out.append(f"a button leans {there:.1f} px towards the mouse and is {back:.1f} px off when it leaves")
    # A real drag over plain text: marked, and what is copied is the text itself.
    page.evaluate("document.querySelectorAll('.prose p')[1].scrollIntoView({block: 'center'})")
    line = page.locator(".prose p").nth(1).bounding_box()
    page.mouse.move(line["x"] + 330, line["y"] + 12)
    page.mouse.down()
    page.mouse.move(line["x"] + 500, line["y"] + 45, steps=8)
    page.mouse.up()
    page.wait_for_timeout(600)
    if len(page.evaluate("getSelection().toString()")) < 20:
        out.append("dragging over a paragraph selected nothing")
    if not page.evaluate(MARKS):
        out.append("selected text has no mark behind it")
    painted = page.evaluate("getComputedStyle(document.querySelector('.prose p'), '::selection').backgroundColor")
    if painted != "rgba(0, 0, 0, 0)":
        out.append(f"the browser paints its own selection too, {painted}")
    # As far as a page goes: the marks add no scroll, and are gone with the selection.
    page.evaluate("getSelection().selectAllChildren(document.querySelector('main'))")
    page.wait_for_timeout(600)
    page.screenshot(path=str(shots / "effects-selection.png"))
    if page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth") > 0:
        out.append("the marks of a whole page make it scroll sideways")
    page.evaluate("getSelection().removeAllRanges()")
    page.wait_for_timeout(500)
    if page.evaluate(MARKS):
        out.append("the marks stay when nothing is selected")
    ctx.close()

    ctx = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    page.goto(url)
    wiggle(page)
    page.evaluate(SELECT)
    page.wait_for_timeout(600)
    if page.evaluate("!!document.querySelector('.trail')"):
        out.append("a phone has a trail")
    if not page.evaluate(MARKS):
        out.append("on a phone selected text has no mark behind it")
    page.screenshot(path=str(shots / "effects-phone.png"))
    ctx.close()

    ctx = browser.new_context(viewport={"width": 1366, "height": 900}, reduced_motion="reduce")
    page = ctx.new_page()
    page.goto(url)
    wiggle(page)
    page.evaluate(SELECT)
    page.wait_for_timeout(100)
    if page.evaluate("!!document.querySelector('.trail')") or lean(page)[0] != 0:
        out.append("something moves with \"reduce motion\" on")
    if not page.evaluate(MARKS):
        out.append("with \"reduce motion\" selected text has no mark behind it")
    ctx.close()
    return [f"effects: {what}" for what in out]


def main(site: Path, shots: Path) -> int:
    shots.mkdir(parents=True, exist_ok=True)
    handler = functools.partial(Quiet, directory=str(site))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_address[1]}/"
    pages = sorted(p.relative_to(site).as_posix() for p in site.rglob("*.html"))
    failures = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch()

        def visit(url, width, height, theme):
            ctx = browser.new_context(viewport={"width": width, "height": height})
            page = ctx.new_page()
            errors = []
            page.on("console", lambda m: errors.append(f"console: {m.text}") if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(f"script: {e}"))
            page.on("requestfailed", lambda r: errors.append(f"request failed: {r.url}"))
            page.on("response", lambda r: errors.append(f"HTTP {r.status}: {r.url}") if r.status >= 400 else None)
            page.goto(f"{base}{url}?theme={theme}")
            page.wait_for_load_state("networkidle")
            page.evaluate("document.fonts.ready")
            return ctx, page, errors

        for url in pages:
            for theme in ("light", "dark"):
                ctx, page, errors = visit(url, 360, 760, theme)
                over = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
                if over > 0:
                    failures.append(f"{url} ({theme}, 360 px): scrolls sideways by {over} px")
                failures += [f"{url}: {e}" for e in errors]
                ctx.close()

        for url in KEY_PAGES:
            for theme in ("light", "dark"):
                for name, w, h in (("desktop", 1366, 900), ("phone", 390, 844)):
                    ctx, page, errors = visit(url, w, h, theme)
                    stem = url.replace("/", "_").removesuffix(".html")
                    page.screenshot(path=str(shots / f"{stem}-{name}-{theme}.png"))
                    failures += [f"{url}: {e}" for e in errors]
                    ctx.close()

        # Every example that has a player: Play, it boots with every asset
        # loaded, and it draws.
        players = sorted(p.relative_to(site).as_posix() for p in (site / "examples").rglob("*.html")
                         if 'class="player"' in p.read_text(encoding="utf-8"))
        for url in players:
            ctx = browser.new_context(viewport={"width": 1366, "height": 900})
            page = ctx.new_page()
            said = []
            page.on("console", lambda m: said.append(m.text))
            page.goto(f"{base}{url}")
            page.click(".play-button")
            for _ in range(60):     # up to 15 s: the .wasm and .data have to arrive
                if any("RAY_TEST_BOOT_OK" in s for s in said):
                    break
                page.wait_for_timeout(250)
            boot = next((s for s in said if "RAY_TEST_BOOT_OK" in s), "")
            if not boot:
                failures.append(f"{url}: Play did not boot the example (no RAY_TEST_BOOT_OK); "
                                f"the console said: {said[:6]}")
            elif "assets_failed=0" not in boot:
                failures.append(f"{url}: the example booted with assets missing: {boot}")
            page.wait_for_timeout(1500)
            shot = page.frame_locator(".player iframe").locator("canvas").screenshot()
            ratio = png_ratio(shot)
            if ratio < 0.01:
                failures.append(f"{url}: the example's canvas is blank (ratio {ratio:.4f})")
            stem = url.replace("/", "_").removesuffix(".html")
            (shots / f"played-{stem}.png").write_bytes(shot)
            ctx.close()
        print(f"  played {len(players)} examples in their pages")

        failures += effects(browser, base, shots)

        # The theme switch, and that the choice survives a reload.
        ctx = browser.new_context(viewport={"width": 1366, "height": 900}, color_scheme="light")
        page = ctx.new_page()
        page.goto(f"{base}manual/core/scenes.html")
        seen = []
        for _ in range(3):
            page.click(".theme-toggle")
            seen.append(page.evaluate("document.documentElement.getAttribute('data-theme') || 'auto'"))
        if seen != ["light", "dark", "auto"]:
            failures.append(f"theme switch cycled {seen}, not light, dark, auto")
        page.click(".theme-toggle")
        page.reload()
        if page.evaluate("document.documentElement.getAttribute('data-theme')") != "light":
            failures.append("the theme chosen is not remembered across a reload")
        dark_bg = None
        page.click(".theme-toggle")
        dark_bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
        if dark_bg != "rgb(18, 18, 22)":
            failures.append(f"the dark theme's background is {dark_bg}, not #121216")

        # Search: open it with "/", find a name, go there with Enter.
        page.goto(f"{base}manual/core/scenes.html")
        page.keyboard.press("/")
        page.wait_for_selector(".search-dialog input")
        page.fill(".search-dialog input", "spawn")
        page.wait_for_selector(".search-results [role=option]")
        first = page.inner_text(".search-results [role=option]")
        if "rmp::Scene::spawn" not in first:
            failures.append(f"searching 'spawn' put {first!r} first, not rmp::Scene::spawn")
        page.keyboard.press("Enter")
        try:
            page.wait_for_url("**/reference/classes/rmp-Scene.html#spawn", timeout=5000)
        except Exception:
            failures.append(f"Enter on the first result went to {page.url}")
        ctx.close()
        browser.close()
    server.shutdown()

    for f in failures:
        print(f"FAIL  {f}")
    if failures:
        print(f"FAIL: {len(failures)} problem(s) in the browser")
        return 1
    print(f"PASS: {len(pages)} pages in Chromium, at 360 px in both themes; theme switch; search; effects")
    return 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]), Path(sys.argv[2])))
