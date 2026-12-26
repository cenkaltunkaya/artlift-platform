import type { Locator, Page } from '@playwright/test';

/**
 * Dokunma hareketleri (denetim test-05): iPhone taklidi (WebKit) `new Touch()` çağrısına izin vermez ve CDP oturumu yalnız
 * Chromium'da vardır. Buradaki yardımcılar iki motorda da çalışır: olaylar düz `Event` üzerine dokunma alanları eklenerek
 * üretilir. Chromium'da basılı tutma yine tarayıcının gerçek dokunma girdisiyle (CDP) yapılır; `E2E_SENTETIK_DOKUNMA=1`
 * verilirse WebKit'in kullandığı yol Chromium'da da denenir.
 */
type Point = { x: number; y: number };

const useCdp = (page: Page) => page.context().browser()?.browserType().name() === 'chromium' && !process.env.E2E_SENTETIK_DOKUNMA;

/**
 * Parmak hareketi: `points` ilkinde dokunur, aralarda kayar, sonuncuda kalkar. `selector` verilirse o öğede, yoksa
 * belgede. `nativeBack`: parmak kalkmadan tarayıcının kendi geri hareketi de bir adım atar (iPhone kenar hareketi).
 */
export function fingerMove(page: Page, points: Point[], opts: { selector?: string; nativeBack?: boolean } = {}) {
  return page.evaluate(
    ({ points, selector, nativeBack }) => {
      const target: EventTarget = selector ? document.querySelector(selector)! : document;
      const fire = (type: string, p: { x: number; y: number }) => {
        const t = { identifier: 1, target: selector ? target : document.body, clientX: p.x, clientY: p.y, pageX: p.x + scrollX, pageY: p.y + scrollY, screenX: p.x, screenY: p.y };
        const on = type === 'touchend' ? [] : [t];
        const ev = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperties(ev, { touches: { value: on }, targetTouches: { value: on }, changedTouches: { value: [t] } });
        target.dispatchEvent(ev);
      };
      fire('touchstart', points[0]!);
      for (const p of points.slice(1)) fire('touchmove', p);
      if (nativeBack) history.back();
      fire('touchend', points[points.length - 1]!);
    },
    { points, selector: opts.selector, nativeBack: opts.nativeBack },
  );
}

/** Yatay çekme (varsayılan: sol kenardan sağa, geri dönüş hareketi). */
export const swipeX = (page: Page, from = 5, to = 300, nativeBack = false) =>
  fingerMove(page, Array.from({ length: 11 }, (_, i) => ({ x: from + ((to - from) * i) / 10, y: 400 })), { nativeBack });

/** Dokun, `holdMs` bekle, `path` noktalarından geçir; `moveFirst`: önce kaydır, sonra bekle. En sonda parmağı kaldırır. */
export async function touchAndHold(page: Page, start: Point, opts: { holdMs?: number; path?: Point[]; beforeLift?: () => Promise<unknown>; moveFirst?: boolean } = {}) {
  const { holdMs = 700, path = [], beforeLift, moveFirst = false } = opts;
  const send = useCdp(page) ? await cdpTouch(page) : syntheticTouch(page);
  await send.down(start);
  if (moveFirst) {
    await page.waitForTimeout(80);
    for (const p of path) await send.move(p);
    await page.waitForTimeout(holdMs);
  } else {
    await page.waitForTimeout(holdMs);
    for (const p of path) await send.move(p);
  }
  await beforeLift?.();
  await send.up();
}

/** Öğeye basılı tutar; `moveY` verilirse parmak hemen kayar (menü açılmamalı). */
export async function longPress(page: Page, target: Locator, ms = 700, moveY = 0) {
  const box = (await target.boundingBox())!;
  const start = { x: box.x + Math.min(60, box.width / 2), y: box.y + box.height / 2 };
  await touchAndHold(page, start, { holdMs: ms, path: moveY ? [{ x: start.x, y: start.y + moveY }] : [], moveFirst: !!moveY });
}

async function cdpTouch(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: Point[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  return {
    down: (p: Point) => send('touchStart', [p]),
    move: (p: Point) => send('touchMove', [p]),
    up: async () => {
      await send('touchEnd', []);
      await cdp.detach();
    },
  };
}

/** Parmağın bastığı öğe hareket boyunca olayların hedefi kalır (tarayıcıdaki gibi); basılı tutma sonrası `click` üretilmez. */
function syntheticTouch(page: Page) {
  const fire = (kind: 'down' | 'move' | 'up', p?: Point) =>
    page.evaluate(
      ({ kind, p }) => {
        const w = window as unknown as { __finger?: { el: Element; x: number; y: number } };
        if (kind === 'down') w.__finger = { el: document.elementFromPoint(p!.x, p!.y)!, ...p! };
        const f = w.__finger!;
        if (p) Object.assign(f, p);
        const pointer = { down: 'pointerdown', move: 'pointermove', up: 'pointerup' }[kind];
        const touch = { down: 'touchstart', move: 'touchmove', up: 'touchend' }[kind];
        const base = { bubbles: true, cancelable: true, composed: true };
        f.el.dispatchEvent(new PointerEvent(pointer, { ...base, pointerId: 11, pointerType: 'touch', isPrimary: true, button: kind === 'move' ? -1 : 0, buttons: kind === 'up' ? 0 : 1, clientX: f.x, clientY: f.y }));
        const t = { identifier: 1, target: f.el, clientX: f.x, clientY: f.y, pageX: f.x + scrollX, pageY: f.y + scrollY, screenX: f.x, screenY: f.y };
        const on = kind === 'up' ? [] : [t];
        const ev = new Event(touch, base);
        Object.defineProperties(ev, { touches: { value: on }, targetTouches: { value: on }, changedTouches: { value: [t] } });
        f.el.dispatchEvent(ev);
        if (kind === 'up') delete w.__finger;
      },
      { kind, p },
    );
  return { down: (p: Point) => fire('down', p), move: (p: Point) => fire('move', p), up: () => fire('up') };
}

/**
 * İki parmakla hareket (büyütme): her çağrıda ekrandaki bütün parmakların yeri verilir; boş dizi parmakları kaldırır.
 * `native`: hareket tarayıcının gerçek dokunma girdisiyle yapılır (tarayıcının kendi kaydırması da çalışır).
 */
export async function fingers(page: Page) {
  if (useCdp(page)) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: Point[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    return { native: true, down: (p: Point[]) => send('touchStart', p), move: (p: Point[]) => send('touchMove', p), up: () => send('touchEnd', []) };
  }
  const fire = (type: 'touchstart' | 'touchmove' | 'touchend', points: Point[]) =>
    page.evaluate(
      ({ type, points }) => {
        const w = window as unknown as { __fingers?: Element };
        if (type === 'touchstart') w.__fingers = document.elementFromPoint(points[0]!.x, points[0]!.y)!;
        const el = w.__fingers!;
        const on = points.map((p, identifier) => ({ identifier, target: el, clientX: p.x, clientY: p.y, pageX: p.x + scrollX, pageY: p.y + scrollY, screenX: p.x, screenY: p.y }));
        const ev = new Event(type, { bubbles: true, cancelable: true, composed: true });
        Object.defineProperties(ev, { touches: { value: on }, targetTouches: { value: on }, changedTouches: { value: on } });
        el.dispatchEvent(ev);
      },
      { type, points },
    );
  return { native: false, down: (p: Point[]) => fire('touchstart', p), move: (p: Point[]) => fire('touchmove', p), up: () => fire('touchend', []) };
}
