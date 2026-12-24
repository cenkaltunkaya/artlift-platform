'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Camera, Trash2, ZoomIn } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from './confirm';
import { Avatar } from './ui/avatar';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';
import { api, del } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { meQueryKey, useMe } from '@/lib/session';
import type { Me } from '@/lib/types';

/** Sunucuya giden kare fotoğrafın kenarı (px). Avatar en çok 80 px çizilir; 512 px keskin ve küçük (≈50-80 KB). */
const OUT = 512;
const MAX_ZOOM = 4;

type Pos = { x: number; y: number };

/** Kırpma: kare çerçevede sürükle (konum) + kaydırıcıyla yakınlaştır; çıktı 512×512 JPEG. */
function Cropper({ src, onReady }: { src: string; onReady: (crop: () => Promise<Blob | null>) => void }) {
  const t = useTranslations('profile.photo');
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [view, setView] = useState(280);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState<Pos>({ x: 0, y: 0 });
  const drag = useRef<{ id: number; start: Pos; from: Pos } | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setView(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = nat ? Math.max(view / nat.w, view / nat.h) * zoom : 1;
  const clamp = (p: Pos, s = scale): Pos => {
    if (!nat) return p;
    const mx = Math.max(0, (nat.w * s - view) / 2);
    const my = Math.max(0, (nat.h * s - view) / 2);
    return { x: Math.min(mx, Math.max(-mx, p.x)), y: Math.min(my, Math.max(-my, p.y)) };
  };
  const shown = clamp(pos);

  useEffect(() => {
    onReady(async () => {
      if (!nat || !img.current) return null;
      const canvas = document.createElement('canvas');
      canvas.width = OUT;
      canvas.height = OUT;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      // Çerçevenin ortası resimde nereye denk geliyor; çerçeve resimde kaç piksel.
      const side = view / scale;
      const sx = nat.w / 2 - shown.x / scale - side / 2;
      const sy = nat.h / 2 - shown.y / scale - side / 2;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, OUT, OUT);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img.current, sx, sy, side, side, 0, 0, OUT, OUT);
      return new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.86));
    });
  });

  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, start: { x: e.clientX, y: e.clientY }, from: shown };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    setPos(clamp({ x: d.from.x + e.clientX - d.start.x, y: d.from.y + e.clientY - d.start.y }));
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 40 : 10;
    const map: Record<string, Pos> = { ArrowLeft: { x: step, y: 0 }, ArrowRight: { x: -step, y: 0 }, ArrowUp: { x: 0, y: step }, ArrowDown: { x: 0, y: -step } };
    const d = map[e.key];
    if (!d) return;
    e.preventDefault();
    setPos(clamp({ x: shown.x + d.x, y: shown.y + d.y }));
  };

  return (
    <div className="flex flex-col items-center gap-4">
      <div
        ref={box}
        role="group"
        tabIndex={0}
        aria-label={t('cropArea')}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onKeyDown={key}
        className="relative aspect-square w-full max-w-72 cursor-grab touch-none overflow-hidden rounded-2xl bg-night outline-none select-none focus-visible:ring-2 focus-visible:ring-brand active:cursor-grabbing"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={img}
          src={src}
          alt=""
          draggable={false}
          onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          style={nat ? { left: '50%', width: nat.w * scale, height: nat.h * scale, transform: `translate(calc(-50% + ${shown.x}px), calc(-50% + ${shown.y}px))` } : { opacity: 0 }}
          className="pointer-events-none absolute top-1/2 max-w-none"
        />
        {/* Yuvarlak önizleme: avatarda görünecek alan. */}
        <div aria-hidden className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_999px_rgba(15,23,42,0.55)]" />
      </div>
      <label className="flex w-full max-w-72 items-center gap-3 text-sm text-muted">
        <ZoomIn className="size-4 shrink-0" aria-hidden />
        <span className="sr-only">{t('zoom')}</span>
        <input
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={zoom}
          onChange={(e) => {
            const z = Number(e.target.value);
            setZoom(z);
            if (nat) setPos((p) => clamp(p, Math.max(view / nat.w, view / nat.h) * z));
          }}
          className="h-10 w-full accent-brand"
        />
      </label>
      <p className="text-center text-[0.8125rem] text-muted">{t('cropHint')}</p>
    </div>
  );
}

/**
 * Profilim'deki fotoğraf (Cenk 22.12.2026): telefonda dokununca kamera veya galeri seçilir; kare kırpılır, 512 px'e
 * küçültülür ve yüklenir. Fotoğraf üst çubuktaki yuvarlakta, personel listesinde ve atama ekranlarında görünür.
 */
export function ProfilePhoto() {
  const t = useTranslations('profile.photo');
  const me = useMe();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const input = useRef<HTMLInputElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const crop = useRef<() => Promise<Blob | null>>(async () => null);
  const has = !!me.user.photoFileId;
  // Görüntüleme kipinde (kurucu başkasının gözüyle bakıyor) değiştirme düğmeleri yok; sunucu zaten reddeder.
  const readOnly = !!me.viewAs;

  useEffect(() => () => void (src && URL.revokeObjectURL(src)), [src]);

  const setPhoto = (photoFileId: string | null) => qc.setQueryData<Me>(meQueryKey, (m) => (m ? { ...m, user: { ...m.user, photoFileId } } : m));

  const pick = (f: File | undefined) => {
    if (input.current) input.current.value = '';
    if (!f) return;
    if (!f.type.startsWith('image/')) return void toast.error(t('notImage'));
    setSrc(URL.createObjectURL(f));
  };

  const save = async () => {
    setBusy(true);
    try {
      const blob = await crop.current();
      if (!blob) throw new Error('crop');
      const fd = new FormData();
      fd.append('file', blob, 'profil.jpg');
      const res = await api<{ photoUrl: string }>('/me/photo', { method: 'POST', form: fd });
      setPhoto(new URL(res.photoUrl, location.href).searchParams.get('v'));
      void qc.invalidateQueries({ queryKey: ['users'] });
      setSrc(null);
      toast.success(t('saved'));
    } catch (e) {
      toast.error(e instanceof Error && e.message === 'crop' ? t('notImage') : errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await del('/me/photo');
      setPhoto(null);
      setRemoving(false);
      toast.success(t('removed'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        disabled={readOnly}
        onClick={() => input.current?.click()}
        aria-label={has ? t('change') : t('upload')}
        className="group relative rounded-full outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:cursor-default"
      >
        <Avatar user={me.user} size="2xl" />
        {!readOnly && (
          <span aria-hidden className="absolute -end-0.5 -bottom-0.5 flex size-8 items-center justify-center rounded-full bg-brand text-on-brand ring-2 ring-surface transition-transform group-active:scale-90">
            <Camera className="size-4" />
          </span>
        )}
      </button>
      {!readOnly && (
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={() => input.current?.click()}>
            {has ? t('change') : t('upload')}
          </Button>
          {has && (
            <Button size="sm" variant="ghost" className="text-danger" onClick={() => setRemoving(true)}>
              <Trash2 className="size-3.5" aria-hidden />
              {t('remove')}
            </Button>
          )}
        </div>
      )}
      {/* accept="image/*": iPhone'da "Fotoğraf çek / Fotoğraf arşivi" seçeneklerini açar (HEIC JPEG'e çevrilir). */}
      <input ref={input} type="file" accept="image/*" className="hidden" data-testid="photo-input" onChange={(e) => pick(e.target.files?.[0])} />

      <Dialog
        open={!!src}
        onOpenChange={(o) => !o && !busy && setSrc(null)}
        title={t('cropTitle')}
        icon={<Camera />}
        footer={
          <div className="flex w-full gap-2 [&>*]:flex-1">
            <Button variant="secondary" disabled={busy} onClick={() => setSrc(null)}>
              {t('cancel')}
            </Button>
            <Button loading={busy} onClick={() => void save()}>
              {t('save')}
            </Button>
          </div>
        }
      >
        {src && <Cropper src={src} onReady={(fn) => (crop.current = fn)} />}
      </Dialog>

      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t('removeTitle')}
        description={t('removeText')}
        confirmLabel={t('remove')}
        danger
        busy={busy}
        onConfirm={remove}
      />
    </div>
  );
}
