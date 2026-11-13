/* ------------------------------------------------------------------ *
 *  Pose sheets — one image holding several poses, cut into sprites.
 *
 *  Generating six poses in one picture is what keeps the animal looking
 *  like the same animal. This takes that picture apart again: it drops
 *  the background, finds the islands of pixels that are left, attaches
 *  small marks (Zzz, motion lines, sparkles) to the nearest big shape,
 *  and hands back one transparent sprite per pose.
 * ------------------------------------------------------------------ */

(function () {
  function loadImage(src) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error("that image would not open"));
      img.src = src;
    });
  }

  /** Flood the background inward from the edges, as the pet cutout does. */
  function backgroundMask(d, w, h, tolerance) {
    // the reference colour is the median of the border pixels
    const samples = [];
    const push = (i) => samples.push([d[i], d[i + 1], d[i + 2]]);
    for (let x = 0; x < w; x++) { push(x * 4); push(((h - 1) * w + x) * 4); }
    for (let y = 0; y < h; y++) { push(y * w * 4); push((y * w + w - 1) * 4); }
    const med = [0, 1, 2].map((c) => {
      const v = samples.map((s) => s[c]).sort((a, b) => a - b);
      return v[v.length >> 1];
    });

    const matches = (p) =>
      Math.abs(d[p * 4] - med[0]) <= tolerance &&
      Math.abs(d[p * 4 + 1] - med[1]) <= tolerance &&
      Math.abs(d[p * 4 + 2] - med[2]) <= tolerance;

    const gone = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    let sp = 0;
    const seed = (p) => { if (!gone[p] && matches(p)) { gone[p] = 1; stack[sp++] = p; } };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (sp > 0) {
      const p = stack[--sp];
      const x = p % w, y = (p / w) | 0;
      if (x > 0) seed(p - 1);
      if (x < w - 1) seed(p + 1);
      if (y > 0) seed(p - w);
      if (y < h - 1) seed(p + w);
    }
    return gone;
  }

  /** Label every connected island of foreground, with its bounding box. */
  function islands(gone, w, h) {
    const label = new Int32Array(w * h);
    const queue = new Int32Array(w * h);
    const out = [];
    let cur = 0;
    for (let start = 0; start < w * h; start++) {
      if (gone[start] || label[start]) continue;
      cur++;
      let head = 0, tail = 0;
      queue[tail++] = start;
      label[start] = cur;
      let x0 = start % w, x1 = x0, y0 = (start / w) | 0, y1 = y0, n = 0;
      while (head < tail) {
        const p = queue[head++];
        n++;
        const x = p % w, y = (p / w) | 0;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1,
                    y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
        for (const q of nb) {
          if (q >= 0 && !gone[q] && !label[q]) { label[q] = cur; queue[tail++] = q; }
        }
      }
      out.push({ x0, y0, x1, y1, n });
    }
    return out;
  }

  const gapBetween = (a, b) => {
    const dx = Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1));
    const dy = Math.max(0, Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1));
    return Math.hypot(dx, dy);
  };

  /**
   * Cut a sheet into sprites.
   * Returns [{ dataUrl, width, height }] in reading order.
   */
  async function sliceSheet(src, opts = {}) {
    const tolerance = opts.tolerance ?? 46;
    const maxSide = opts.maxSide ?? 440;

    const img = await loadImage(src);
    // work at a sane size; very large sheets make the flood fill crawl
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const w = Math.round(img.width * scale);
    const h = Math.round(img.height * scale);

    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const id = ctx.getImageData(0, 0, w, h);
    const d = id.data;

    const gone = backgroundMask(d, w, h, tolerance);
    const all = islands(gone, w, h);
    const total = w * h;

    // big shapes are the poses; everything smaller is a mark belonging to one
    const anchors = all.filter((b) => b.n > total * 0.012);
    const marks = all.filter((b) => b.n <= total * 0.012 && b.n > total * 0.0002);
    if (!anchors.length) return [];

    const groups = anchors.map((a) => ({ x0: a.x0, y0: a.y0, x1: a.x1, y1: a.y1 }));
    for (const m of marks) {
      let best = -1, bd = Infinity;
      anchors.forEach((a, i) => {
        const g = gapBetween(m, a);
        if (g < bd) { bd = g; best = i; }
      });
      if (best >= 0 && bd <= w * 0.06) {
        const g = groups[best];
        g.x0 = Math.min(g.x0, m.x0); g.y0 = Math.min(g.y0, m.y0);
        g.x1 = Math.max(g.x1, m.x1); g.y1 = Math.max(g.y1, m.y1);
      }
    }

    // reading order: rows down the sheet, then left to right inside a row
    groups.sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1));
    const rows = [];
    for (const g of groups) {
      const cy = (g.y0 + g.y1) / 2;
      const row = rows.find((r) => Math.abs(cy - r.cy) < h * 0.18);
      if (row) row.items.push(g);
      else rows.push({ cy, items: [g] });
    }
    const ordered = [];
    rows.sort((a, b) => a.cy - b.cy);
    for (const r of rows) {
      r.items.sort((a, b) => (a.x0 + a.x1) - (b.x0 + b.x1));
      ordered.push(...r.items);
    }

    // apply the alpha once, then crop each sprite out of it
    for (let p = 0; p < w * h; p++) d[p * 4 + 3] = gone[p] ? 0 : 255;
    ctx.putImageData(id, 0, 0);

    return ordered.map((g) => {
      const pad = 4;
      const x0 = Math.max(0, g.x0 - pad), y0 = Math.max(0, g.y0 - pad);
      const x1 = Math.min(w - 1, g.x1 + pad), y1 = Math.min(h - 1, g.y1 + pad);
      const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
      const k = Math.min(1, maxSide / Math.max(cw, ch));
      const out = document.createElement("canvas");
      out.width = Math.round(cw * k);
      out.height = Math.round(ch * k);
      out.getContext("2d").drawImage(cv, x0, y0, cw, ch, 0, 0, out.width, out.height);
      return { dataUrl: out.toDataURL("image/png"), width: out.width, height: out.height };
    });
  }

  window.posegen = { sliceSheet, loadImage };
})();
