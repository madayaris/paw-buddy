/* Background removal: flood fill inward from the edges of the photo,
   erase anything that matches the border colours, then crop the empty
   margins so the pet stands on the floor instead of floating above it. */
(function () {
  function loadImage(src) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error("that image would not open"));
      img.src = src;
    });
  }

  function cutout(img, tolerance, maxSide) {
    const max = maxSide || 460;
    const s = Math.min(1, max / img.width, max / img.height);
    const w = Math.max(1, Math.round(img.width * s));
    const h = Math.max(1, Math.round(img.height * s));

    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);

    const id = ctx.getImageData(0, 0, w, h);
    const d = id.data;

    const buckets = new Map();
    const tally = (i) => {
      const k = ((d[i] >> 5) << 10) | ((d[i + 1] >> 5) << 5) | (d[i + 2] >> 5);
      const b = buckets.get(k) || { n: 0, r: 0, g: 0, bl: 0 };
      b.n++; b.r += d[i]; b.g += d[i + 1]; b.bl += d[i + 2];
      buckets.set(k, b);
    };
    for (let x = 0; x < w; x++) { tally(x * 4); tally(((h - 1) * w + x) * 4); }
    for (let y = 0; y < h; y++) { tally(y * w * 4); tally((y * w + w - 1) * 4); }

    const refs = [...buckets.values()]
      .sort((a, b) => b.n - a.n).slice(0, 6)
      .map((b) => [b.r / b.n, b.g / b.n, b.bl / b.n]);

    const near = (i) => {
      for (let k = 0; k < refs.length; k++) {
        const r = refs[k];
        if (Math.abs(d[i] - r[0]) <= tolerance &&
            Math.abs(d[i + 1] - r[1]) <= tolerance &&
            Math.abs(d[i + 2] - r[2]) <= tolerance) return true;
      }
      return false;
    };

    const gone = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    let sp = 0;
    const seed = (p) => { if (!gone[p] && near(p * 4)) { gone[p] = 1; stack[sp++] = p; } };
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

    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let p = 0; p < w * h; p++) {
      let a = 255;
      if (gone[p]) a = 0;
      else {
        const x = p % w, y = (p / w) | 0;
        let n = 0;
        if (x > 0 && gone[p - 1]) n++;
        if (x < w - 1 && gone[p + 1]) n++;
        if (y > 0 && gone[p - w]) n++;
        if (y < h - 1 && gone[p + w]) n++;
        a = n >= 3 ? 90 : n >= 1 ? 190 : 255;
      }
      d[p * 4 + 3] = a;
      if (a > 20) {
        const x = p % w, y = (p / w) | 0;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    ctx.putImageData(id, 0, 0);
    if (maxX < 0) return cv.toDataURL("image/png");

    minX = Math.max(0, minX - 2); minY = Math.max(0, minY - 2);
    maxX = Math.min(w - 1, maxX + 2); maxY = Math.min(h - 1, maxY + 2);
    const out = document.createElement("canvas");
    out.width = maxX - minX + 1;
    out.height = maxY - minY + 1;
    out.getContext("2d").drawImage(cv, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
    return out.toDataURL("image/png");
  }

  function shrink(img, maxSide) {
    const max = maxSide || 460;
    const s = Math.min(1, max / img.width, max / img.height);
    const cv = document.createElement("canvas");
    cv.width = Math.round(img.width * s);
    cv.height = Math.round(img.height * s);
    cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL("image/png");
  }

  /** Re-encode any image to a jpeg the API will accept (handles HEIC too). */
  async function toApiImage(dataUrl) {
    const img = await loadImage(dataUrl);
    const s = Math.min(1, 1400 / Math.max(img.width, img.height));
    const cv = document.createElement("canvas");
    cv.width = Math.round(img.width * s);
    cv.height = Math.round(img.height * s);
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL("image/jpeg", 0.85).split(",")[1];
  }

  window.cutout = { loadImage, cutout, shrink, toApiImage };
})();
