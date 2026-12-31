// What moves: the trail of pixels behind the mouse, the buttons that lean towards
// it, and the marks drawn behind selected text. None of it is needed to read a
// page, and each one stands aside where it would be in the way: with "reduce
// motion" on nothing moves, and with no mouse there is no trail and no leaning.
(function () {
  "use strict";
  var still = window.matchMedia("(prefers-reduced-motion: reduce)");
  var mouse = window.matchMedia("(hover: hover) and (pointer: fine)");
  var forced = window.matchMedia("(forced-colors: active)");

  // --- the trail ---------------------------------------------------------------
  // The screen is a grid; a cell the mouse crosses lights up, shrinks and is gone.
  // Drawn only while there is one lit: with the mouse still, nothing runs.
  var CELL = 9;
  var LIFE = 480;  // ms
  var canvas = null, pen = null, colour = "", lit = new Map(), last = null, drawing = 0;

  function sizeCanvas() {
    var dense = window.devicePixelRatio || 1;
    canvas.width = Math.ceil(window.innerWidth * dense);
    canvas.height = Math.ceil(window.innerHeight * dense);
    pen.setTransform(dense, 0, 0, dense, 0, 0);
  }
  function light(x, y, now, life) {
    lit.set(x + "," + y, { x: x, y: y, at: now, life: life });
  }
  function drawTrail(now) {
    pen.clearRect(0, 0, window.innerWidth, window.innerHeight);
    pen.fillStyle = colour;
    lit.forEach(function (c, key) {
      var left = 1 - (now - c.at) / c.life;
      if (left <= 0) { lit.delete(key); return; }
      // In whole pixels and four steps, so it reads as pixels and not as a glow.
      var side = Math.ceil(left * 4) / 4 * (CELL - 2);
      pen.globalAlpha = Math.min(1, left * 1.4);
      pen.fillRect(Math.round(c.x * CELL + (CELL - side) / 2),
                   Math.round(c.y * CELL + (CELL - side) / 2), Math.round(side), Math.round(side));
    });
    drawing = lit.size ? requestAnimationFrame(drawTrail) : 0;
  }
  function onMove(e) {
    // Not while something is dragged: selecting text has its own marks.
    if (e.pointerType !== "mouse" || !mouse.matches || e.buttons || still.matches) { last = null; return; }
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.className = "trail";
      canvas.setAttribute("aria-hidden", "true");
      pen = canvas.getContext("2d");
      if (!pen) return;
      document.body.appendChild(canvas);
      sizeCanvas();
      window.addEventListener("resize", sizeCanvas);
    }
    var now = performance.now();
    var x = Math.floor(e.clientX / CELL), y = Math.floor(e.clientY / CELL);
    if (last && (last.x !== x || last.y !== y)) {
      // Every cell between the last place and this one: a fast mouse skips many.
      var steps = Math.max(Math.abs(x - last.x), Math.abs(y - last.y));
      for (var i = Math.max(1, steps - 60); i <= steps; i++) {
        var cx = Math.round(last.x + (x - last.x) * i / steps);
        var cy = Math.round(last.y + (y - last.y) * i / steps);
        light(cx, cy, now, LIFE);
        // And now and then one beside it, gone sooner.
        if (Math.random() < 0.28) {
          light(cx + (Math.random() < 0.5 ? -1 : 1), cy + (Math.random() < 0.5 ? -1 : 1), now, LIFE / 2);
        }
      }
      if (!drawing) {
        colour = getComputedStyle(canvas).color;  // the theme's, asked when it wakes up
        drawing = requestAnimationFrame(drawTrail);
      }
    }
    last = { x: x, y: y };
  }
  document.addEventListener("pointermove", onMove, { passive: true });
  document.documentElement.addEventListener("pointerleave", function () { last = null; });

  // --- buttons that lean towards the mouse --------------------------------------
  var LEAN = 0.3;   // of the way from the button's middle to the mouse
  var FURTHEST = 7;  // px
  var BUTTONS = ".icon-button, .play-button, .takeaway-toggle";
  function leanOf(way) { return Math.max(-FURTHEST, Math.min(FURTHEST, way * LEAN)); }
  document.addEventListener("pointerover", function (e) {
    if (e.pointerType !== "mouse" || !mouse.matches || still.matches) return;
    var button = e.target.closest && e.target.closest(BUTTONS);
    if (!button || button.classList.contains("leans")) return;
    // Where it is when nobody touches it: what moves is measured once.
    var box = button.getBoundingClientRect();
    var now = getComputedStyle(button).translate.split(" ").map(parseFloat);
    var middle = { x: box.left + box.width / 2 - (now[0] || 0), y: box.top + box.height / 2 - (now[1] || 0) };
    function follow(m) {
      button.style.setProperty("--lean-x", leanOf(m.clientX - middle.x) + "px");
      button.style.setProperty("--lean-y", leanOf(m.clientY - middle.y) + "px");
    }
    function letGo() {
      button.classList.remove("leans");
      button.style.removeProperty("--lean-x");
      button.style.removeProperty("--lean-y");
      button.removeEventListener("pointermove", follow);
      button.removeEventListener("pointerleave", letGo);
      window.removeEventListener("scroll", letGo);
    }
    button.classList.add("leans");
    button.addEventListener("pointermove", follow, { passive: true });
    button.addEventListener("pointerleave", letGo);
    window.addEventListener("scroll", letGo, { passive: true, once: true });
    follow(e);
  });

  // --- selected text ---------------------------------------------------------------
  // The browser's selection stays: it is what is copied, what a keyboard moves and
  // what a phone's handles hold. Only its colour is taken away, and behind the text
  // goes one rounded shape that follows it a moment later.
  //
  // An iPhone paints its own whatever the page says, so there it is left alone.
  var page = document.querySelector("main.page");
  var iphone = window.CSS && CSS.supports("-webkit-touch-callout", "none");
  if (!page || iphone || forced.matches || !document.createTreeWalker) return;

  var SVG = "http://www.w3.org/2000/svg";
  var ROUND = 6, FOLLOW = 75, FADE = 160;  // px, ms, ms
  var layer = document.createElementNS(SVG, "svg");
  var shape = document.createElementNS(SVG, "path");
  layer.setAttribute("class", "selection-marks");
  layer.setAttribute("aria-hidden", "true");
  layer.appendChild(shape);
  document.body.appendChild(layer);
  document.documentElement.classList.add("draws-selection");

  // The text of the page that is selected and near the screen, a box a piece, from
  // the top left of the document. All of a long page may be selected: what is far
  // away is skipped a whole element at a time.
  function selectedBoxes(range) {
    var boxes = [], sx = window.scrollX, sy = window.scrollY;
    var above = -window.innerHeight, below = 2 * window.innerHeight;
    var root = range.commonAncestorContainer;
    if (root.nodeType !== 1) root = root.parentNode;
    if (!page.contains(root)) root = page;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (!range.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
        if (node.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
        if (/^(BUTTON|svg|SCRIPT|STYLE|IFRAME)$/.test(node.nodeName) ||
            node.classList.contains("visually-hidden")) return NodeFilter.FILTER_REJECT;
        var box = node.getBoundingClientRect();
        return box.height && (box.bottom < above || box.top > below)
          ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      }
    });
    var one = document.createRange(), node, scroller = null, clip = null;
    while ((node = walker.nextNode())) {
      if (!node.data.trim()) continue;
      one.selectNodeContents(node);
      if (node === range.startContainer) one.setStart(node, range.startOffset);
      if (node === range.endContainer) one.setEnd(node, range.endOffset);
      if (one.collapsed) continue;
      // What scrolls sideways, a block of code or a wide table, cuts what is in it.
      var inside = scrollerOf(node.parentNode);
      if (inside !== scroller) { scroller = inside; clip = inside && inside.getBoundingClientRect(); }
      var rects = one.getClientRects();
      for (var i = 0; i < rects.length; i++) {
        var r = rects[i], left = r.left, right = r.right;
        if (clip) { left = Math.max(left, clip.left + 4); right = Math.min(right, clip.right - 4); }
        if (right - left < 1 || r.height < 1) continue;
        boxes.push({ left: left + sx, right: right + sx, top: r.top + sy, bottom: r.bottom + sy });
      }
    }
    return boxes;
  }
  function scrollerOf(element) {
    for (var e = element; e && e !== page; e = e.parentElement) {
      if (e.scrollWidth > e.clientWidth + 1 && /auto|scroll|hidden/.test(getComputedStyle(e).overflowX)) return e;
    }
    return null;
  }

  // One row a line of text: pieces of a line that are next to each other are one,
  // and those that are not, two cells of a table, are two.
  function rowsOf(boxes) {
    var rows = [], lines = [];
    boxes.sort(function (a, b) { return a.top + a.bottom - b.top - b.bottom; });
    boxes.forEach(function (b) {
      var line = lines[lines.length - 1], a = line && line[0];
      var shared = a ? Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) : 0;
      if (a && shared > 0.5 * Math.min(a.bottom - a.top, b.bottom - b.top)) line.push(b);
      else lines.push([b]);
    });
    lines.forEach(function (line) {
      var r = null;
      line.sort(function (a, b) { return a.left - b.left; });
      line.forEach(function (b) {
        if (r && b.left < r.right + 14) {
          r.right = Math.max(r.right, b.right);
          r.top = Math.min(r.top, b.top);
          r.bottom = Math.max(r.bottom, b.bottom);
        } else rows.push(r = { left: b.left, right: b.right, top: b.top, bottom: b.bottom });
      });
    });
    rows.sort(function (a, b) { return a.top - b.top || a.left - b.left; });
    rows.forEach(function (r) { r.left -= 3; r.right += 3; r.top -= 1; r.bottom += 1; });
    // Lines of one paragraph meet halfway: the shape is one, with no stripes.
    rows.forEach(function (r, i) {
      for (var k = i + 1; k < rows.length && k < i + 6; k++) {
        var n = rows[k], gap = n.top - r.bottom;
        if (n.left < r.right && n.right > r.left && Math.abs(gap) < 0.75 * (r.bottom - r.top)) {
          r.bottom = n.top = (r.bottom + n.top) / 2;
          return;
        }
      }
    });
    return rows;
  }

  // The outline of the rows, down their right sides and up their left ones, each
  // corner round, the ones that go in too.
  function outline(rows) {
    var d = "", used = [];
    rows.forEach(function (first, i) {
      if (used[i] || first.right - first.left < 0.5) return;
      var run = [copyOf(first)];
      used[i] = true;
      for (var k = i + 1; k < rows.length && k < i + 400; k++) {
        var end = run[run.length - 1], n = rows[k];
        if (!used[k] && Math.abs(n.top - end.bottom) < 0.6 &&
            n.left < end.right - 2 * ROUND && n.right > end.left + 2 * ROUND) {
          // Two sides that are nearly one are one: no notch of a few pixels.
          n = copyOf(n);
          if (Math.abs(n.left - end.left) < 6) n.left = end.left = Math.min(n.left, end.left);
          if (Math.abs(n.right - end.right) < 6) n.right = end.right = Math.max(n.right, end.right);
          run.push(n);
          used[k] = true;
        }
      }
      var points = [];
      run.forEach(function (r) { points.push([r.right, r.top], [r.right, r.bottom]); });
      run.slice().reverse().forEach(function (r) { points.push([r.left, r.bottom], [r.left, r.top]); });
      d += rounded(points);
    });
    return d;
  }
  function copyOf(r) { return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; }
  function rounded(points) {
    points = points.filter(function (p, k) {
      var q = points[(k + 1) % points.length];
      return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) > 0.01;
    });
    var d = "", n = points.length;
    points.forEach(function (p, k) {
      var before = points[(k + n - 1) % n], after = points[(k + 1) % n];
      var a = Math.hypot(before[0] - p[0], before[1] - p[1]), b = Math.hypot(after[0] - p[0], after[1] - p[1]);
      var r = Math.min(ROUND, a / 2, b / 2);
      var from = [p[0] + (before[0] - p[0]) * r / a, p[1] + (before[1] - p[1]) * r / a];
      var to = [p[0] + (after[0] - p[0]) * r / b, p[1] + (after[1] - p[1]) * r / b];
      d += (k ? "L" : "M") + from[0].toFixed(1) + " " + from[1].toFixed(1) +
           "Q" + p[0].toFixed(1) + " " + p[1].toFixed(1) + " " + to[0].toFixed(1) + " " + to[1].toFixed(1);
    });
    return d + "Z";
  }

  // What is shown goes after what is selected: each row from where it is to where
  // it should be, a new one from the end the selection grows by.
  var shown = [], wanted = [], running = 0, before = 0, asked = 0, alpha = 0;
  function paint() {
    shape.setAttribute("d", outline(shown));
    layer.style.opacity = alpha.toFixed(3);
  }
  function step(now) {
    var passed = Math.min(64, now - before), share = 1 - Math.exp(-passed / FOLLOW), moving = false;
    before = now;
    if (!wanted.length) {
      alpha = Math.max(0, alpha - passed / FADE);
      moving = alpha > 0;
      if (!moving) shown = [];
    } else {
      alpha = Math.min(1, alpha + passed / FADE);
      moving = alpha < 1;
      shown.forEach(function (r) {
        ["left", "right", "top", "bottom"].forEach(function (side) {
          var way = r.to[side] - r[side];
          // Up and down at once: a line's height is no movement of the reader's.
          if (Math.abs(way) < 0.4 || side === "top" || side === "bottom") r[side] = r.to[side];
          else { r[side] += way * share; moving = true; }
        });
      });
      shown = shown.filter(function (r) { return !r.goes || r.right - r.left > 1; });
    }
    paint();
    running = moving ? requestAnimationFrame(step) : 0;
  }
  function aim(rows, atOnce) {
    wanted = rows;
    if (rows.length) {
      var old = alpha > 0 ? shown.filter(function (r) { return !r.goes; }) : [];
      var selection = document.getSelection(), back = false;
      if (selection.anchorNode) {
        var place = selection.anchorNode.compareDocumentPosition(selection.focusNode);
        back = place ? !!(place & Node.DOCUMENT_POSITION_PRECEDING) : selection.focusOffset < selection.anchorOffset;
      }
      shown = rows.map(function (to) {
        var from = null;
        old = old.filter(function (r) {
          if (from || Math.abs(r.to.top - to.top) > 3 || r.to.left > to.right || r.to.right < to.left) return true;
          from = r;
          return false;
        });
        var start = back ? to.right : to.left;
        return from ? { left: from.left, right: from.right, top: from.top, bottom: from.bottom, to: to }
                    : { left: back ? start - 1 : start, right: back ? start : start + 1,
                        top: to.top, bottom: to.bottom, to: to };
      });
      // A line that is no longer selected goes back the way it came.
      old.forEach(function (r) {
        var end = back ? r.to.right : r.to.left;
        r.goes = true;
        r.to = { left: end, right: end, top: r.top, bottom: r.bottom };
        shown.push(r);
      });
      shown.sort(function (a, b) { return a.top - b.top || a.left - b.left; });
    }
    if (atOnce || still.matches) {
      shown = rows.map(function (to) {
        return { left: to.left, right: to.right, top: to.top, bottom: to.bottom, to: to };
      });
      alpha = rows.length ? 1 : 0;
      paint();
    } else if (!running && (rows.length || alpha)) {
      before = performance.now();
      running = requestAnimationFrame(step);
    }
  }
  function look(atOnce) {
    var selection = document.getSelection(), rows = [];
    if (selection && !selection.isCollapsed) {
      for (var i = 0; i < selection.rangeCount; i++) {
        var range = selection.getRangeAt(i);
        if (range.intersectsNode(page)) rows = rows.concat(rowsOf(selectedBoxes(range)));
      }
    }
    if (rows.length || wanted.length) aim(rows, atOnce);
  }
  var hurry = false;
  function ask(atOnce) {
    hurry = hurry || atOnce;
    if (!asked) asked = requestAnimationFrame(function () {
      asked = 0;
      var now = hurry;
      hurry = false;
      look(now);
    });
  }
  document.addEventListener("selectionchange", function () { ask(false); });
  // The page moving under a selection is no selection: the marks are put there.
  var scrolled = 0;
  document.addEventListener("scroll", function (e) {
    if (!wanted.length) return;
    // The marks scroll with the page; what is new is only what was far away.
    if (e.target === document && Math.abs(window.scrollY - scrolled) < window.innerHeight / 2) return;
    scrolled = window.scrollY;
    ask(true);
  }, { capture: true, passive: true });
  if (window.ResizeObserver) new ResizeObserver(function () { if (wanted.length) ask(true); }).observe(page);
})();
