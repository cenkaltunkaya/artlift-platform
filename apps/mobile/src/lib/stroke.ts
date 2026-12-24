import type { Stroke } from './signature-png';

/**
 * mobil-17 — imza çizgisinin hafifletilmesi (saf). Parmak saniyede 60-120 nokta üretir; düz giden kısımdaki noktalar
 * görüntüyü değiştirmez ama her biri ekranda ayrı bir kutu demektir. Ramer-Douglas-Peucker, `tolerance` px sapmayla.
 */
export function simplifyStroke(p: Stroke, tolerance = 0.35): Stroke {
  const n = p.length >> 1;
  if (n < 3) return p;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = p[a * 2]!;
    const ay = p[a * 2 + 1]!;
    const dx = p[b * 2]! - ax;
    const dy = p[b * 2 + 1]! - ay;
    const len2 = dx * dx + dy * dy;
    let far = -1;
    let max = tolerance;
    for (let i = a + 1; i < b; i++) {
      const x = p[i * 2]! - ax;
      const y = p[i * 2 + 1]! - ay;
      // Doğru parçasına uzaklık (geri dönen çizgide uç nokta kaybolmasın diye uçlara sıkıştırılır).
      const t = len2 ? Math.max(0, Math.min(1, (x * dx + y * dy) / len2)) : 0;
      const d = Math.hypot(x - t * dx, y - t * dy);
      if (d > max) {
        max = d;
        far = i;
      }
    }
    if (far > 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  const out: Stroke = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2]!, p[i * 2 + 1]!);
  return out;
}

/** Çizginin parça aralıkları [ilk, son] (nokta sırası; komşu parçalar ortak noktada birleşir). Dolu parça bir daha çizilmez. */
export function strokeChunks(points: number, size = 24): [number, number][] {
  if (points <= 1) return points ? [[0, 0]] : [];
  const out: [number, number][] = [];
  for (let a = 0; a < points - 1; a += size) out.push([a, Math.min(points - 1, a + size)]);
  return out;
}
