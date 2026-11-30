// The overlay audit, run in the page: see overlays.spec.mjs.
/**
 * Scroll every scroll container part way, then check every positioned element over content. Returns the
 * problems as readable strings. Exported to the page as a string so the same check runs everywhere.
 */
export function audit(fraction) {
  const began = performance.now();
  const problems = [];
  const describe = (el) => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : "") + (el.getAttribute("aria-label") ? '[aria-label="' + el.getAttribute("aria-label") + '"]' : "");
  const alphaOf = (color) => {
    const m = String(color).match(/rgba?\(([^)]+)\)/);
    if (!m) return color === "transparent" ? 0 : 1;
    const parts = m[1].split(/[,\s/]+/).filter(Boolean);
    return parts.length >= 4 ? Number(parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parts[3]) : 1;
  };
  const visible = (el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    // checkVisibility also sees an ancestor's opacity 0 or visibility hidden (a closed tooltip).
    return el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && s.visibility !== "hidden" && Number(s.opacity) > 0 && r.width >= 4 && r.height >= 4 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  const floating = (el) => ["sticky", "fixed", "absolute"].includes(getComputedStyle(el).position);
  const points = (el) => {
    const r = el.getBoundingClientRect();
    const xs = [r.left + 2, r.left + r.width / 2, r.right - 2], ys = [r.top + 2, r.top + r.height / 2, r.bottom - 2];
    return xs.flatMap((x) => ys.map((y) => [x, y])).filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
  };
  // The part of a rect that is really shown: inside every ancestor that clips its overflow.
  const clip = (r, el) => {
    let box = { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    for (let a = el; a && a !== document.documentElement; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.overflowX === "visible" && s.overflowY === "visible") continue;
      const c = a.getBoundingClientRect();
      box = { left: Math.max(box.left, c.left), right: Math.min(box.right, c.right), top: Math.max(box.top, c.top), bottom: Math.min(box.bottom, c.bottom) };
    }
    return box.right - box.left > 1 && box.bottom - box.top > 1 ? box : null;
  };
  const textRects = (el, skip = null, limit = Infinity) => {
    const out = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && out.length < limit; node = walker.nextNode()) {
      if (skip?.contains(node)) continue;
      if (!node.nodeValue.trim() || !node.parentElement || !visible(node.parentElement)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        const shown = clip(r, node.parentElement);
        if (shown) out.push(shown);
      }
    }
    return out;
  };
  // Scroll everything part way, so content sits under whatever floats over it.
  for (const el of document.querySelectorAll("*")) {
    const s = getComputedStyle(el);
    if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 20) el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * fraction);
    if (/(auto|scroll)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 20) el.scrollLeft = Math.round((el.scrollWidth - el.clientWidth) * fraction);
  }
  if (document.scrollingElement.scrollHeight > innerHeight + 20) document.scrollingElement.scrollTop = Math.round((document.scrollingElement.scrollHeight - innerHeight) * fraction);
  const checked = [];
  // With a modal dialog open, the rest of the page sits under its backdrop on purpose: check the dialog only.
  const modal = document.querySelector("[aria-modal='true']");
  for (const el of (modal ?? document).querySelectorAll(modal ? "*" : ".app *, body > *")) {
    if (!floating(el) || !visible(el)) continue;
    if (el.closest("[aria-hidden='true'], .visually-hidden, .browser-test-frames")) continue;
    // A modal backdrop dims the page on purpose; the dialog inside it is checked like everything else.
    if (el.matches(".dialog-backdrop")) continue;
    if (getComputedStyle(el).pointerEvents === "none" && !el.textContent.trim()) continue;
    // What is painted under it: elements at its points that are neither it, inside it, nor its ancestors.
    const under = new Set();
    for (const [x, y] of points(el)) {
      const stack = document.elementsFromPoint(x, y);
      const at = stack.indexOf(el);
      if (at < 0) continue;
      for (const below of stack.slice(at + 1)) if (!below.contains(el) && !el.contains(below)) under.add(below);
    }
    // Only content counts: something with its own text or a painted box (not just a wrapper).
    const content = [...under].filter((u) => [...u.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim()) || alphaOf(getComputedStyle(u).backgroundColor) > 0 || ["IMG", "CANVAS", "SVG", "VIDEO", "IFRAME", "INPUT", "TEXTAREA"].includes(u.tagName));
    if (!content.length) continue;
    checked.push(describe(el));
    // Its effective background: its own, or an ancestor's that is still above that content (an ancestor
    // that holds the content paints below it).
    let opaque = false;
    for (let a = el; a && a !== document.documentElement; a = a.parentElement) {
      if (content.some((u) => a.contains(u))) break;
      const s = getComputedStyle(a);
      if (Number(s.opacity) < 1) break;
      if (alphaOf(s.backgroundColor) >= 0.99) {
        opaque = true;
        break;
      }
    }
    if (!opaque) problems.push(describe(el) + ": see-through over " + describe(content[0]) + " (background " + getComputedStyle(el).backgroundColor + ")");
    // On top: its own text is what the pointer reaches. (Hit testing skips pointer-events: none, as in a
    // tooltip, so the check makes it hit-testable for the moment.)
    const passThrough = [el, ...el.querySelectorAll("*")].filter((n) => getComputedStyle(n).pointerEvents === "none").map((n) => [n, n.style.getPropertyValue("pointer-events"), n.style.getPropertyPriority("pointer-events")]);
    for (const [n] of passThrough) n.style.setProperty("pointer-events", "auto", "important");
    for (const r of textRects(el, null, 6)) {
      const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
      const top = document.elementFromPoint(x, y);
      // Under another pinned layer (an opaque sticky bar it scrolls beneath) is fine; under anything else is not.
      let layer = top;
      while (layer && !floating(layer)) layer = layer.parentElement;
      const underBar = layer && !layer.contains(el) && [layer, ...layer.querySelectorAll("*")].some((n) => n.contains(top) && alphaOf(getComputedStyle(n).backgroundColor) >= 0.99);
      if (top && !el.contains(top) && !top.contains(el) && !underBar) {
        problems.push(describe(el) + ": covered by " + describe(top));
        break;
      }
    }
    for (const [n, value, priority] of passThrough) value ? n.style.setProperty("pointer-events", value, priority) : n.style.removeProperty("pointer-events");
    // Inside a lesson, a floating element never covers the lesson's own text.
    const lesson = el.closest(".lesson-html");
    if (lesson && getComputedStyle(el).position === "absolute") {
      const box = el.getBoundingClientRect();
      const hit = textRects(lesson, el).find((r) => r.left < box.right && box.left < r.right && r.top < box.bottom && box.top < r.bottom);
      if (hit) problems.push(describe(el) + ": covers lesson text");
    }
  }
  return { problems: [...new Set(problems)], checked: checked.length, ms: Math.round(performance.now() - began) };
}

