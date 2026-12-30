function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [255, 255, 255];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function sampleCornerColor(data: Uint8ClampedArray, w: number, h: number): [number, number, number] {
  const coords = [
    [0, 0],
    [Math.max(0, w - 1), 0],
    [0, Math.max(0, h - 1)],
    [Math.max(0, w - 1), Math.max(0, h - 1)],
  ];
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (const [x, y] of coords) {
    const i = (y * w + x) * 4;
    if (data[i + 3] > 20) {
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      count++;
    }
  }
  if (count === 0) return [255, 255, 255];
  return [Math.round(r / count), Math.round(g / count), Math.round(b / count)];
}

/**
 * Non-destructively removes a solid background color from an imported logo image
 * using Euclidean RGB distance + feathered alpha softness, returning a PNG data URL.
 */
export async function removeLogoBackground(
  dataUrl: string,
  options: {
    color?: string; // hex or "auto"
    tolerance?: number; // 0..100
    softness?: number; // 0..100
  } = {},
): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Could not decode logo image."));
    el.src = dataUrl;
  });

  // Cap processing dimensions for instant UI response on giant photos
  const maxDim = 1024;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return dataUrl;

  ctx.drawImage(img, 0, 0, w, h);
  const frame = ctx.getImageData(0, 0, w, h);
  const data = frame.data;

  const [kr, kg, kb] =
    !options.color || options.color === "auto"
      ? sampleCornerColor(data, w, h)
      : hexToRgb(options.color);

  const tol = ((options.tolerance ?? 22) / 100) * 442;
  const soft = Math.max(1, ((options.softness ?? 12) / 100) * 140);

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const dist = Math.hypot(data[i] - kr, data[i + 1] - kg, data[i + 2] - kb);
    if (dist <= tol) {
      data[i + 3] = 0;
    } else if (dist < tol + soft) {
      const factor = (dist - tol) / soft;
      data[i + 3] = Math.round(data[i + 3] * factor);
    }
  }

  ctx.putImageData(frame, 0, 0);
  return canvas.toDataURL("image/png");
}
