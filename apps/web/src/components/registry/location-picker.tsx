'use client';
import { Crosshair, ExternalLink, MapPin, Search, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';

const KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? '';
/** Google Haritalar anahtarı tanımlı mı (yoksa haritalar hiç yüklenmez; dağıtım panosu bilgi kutusu gösterir). */
export const hasMapsKey = () => Boolean(KEY);
/** Varsayılan merkez: Bursa. */
export const DEFAULT_CENTER = { lat: 40.1885, lng: 29.061 };

let loader: Promise<typeof google.maps> | null = null;
/** Google Haritalar betiğini bir kez yükler. Anahtar yoksa hiç yüklenmez. */
export function loadMaps(locale: string): Promise<typeof google.maps> {
  loader ??= new Promise((resolve, reject) => {
    const cb = `__artliftMaps${Date.now()}`;
    (window as unknown as Record<string, () => void>)[cb] = () => resolve(google.maps);
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(KEY)}&language=${locale}&region=TR&loading=async&callback=${cb}`;
    s.async = true;
    s.onerror = () => {
      loader = null;
      reject(new Error('maps'));
    };
    document.head.appendChild(s);
  });
  return loader;
}

export const mapsUrl = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
export const directionsUrl = (lat: number, lng: number) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

type Value = { latitude: number | null; longitude: number | null };

/**
 * Bina konumu. Google anahtarı varsa: adres arama + tıklanabilir/sürüklenebilir işaretli harita.
 * Anahtar yoksa (ya da harita yüklenemezse): enlem/boylam alanları ve "Konumumu kullan" ile çalışır.
 */
export function LocationPicker({
  value,
  onChange,
  addressHint,
  disabled,
  locale,
}: {
  value: Value;
  onChange: (v: Value) => void;
  addressHint?: string;
  disabled?: boolean;
  locale: string;
}) {
  const t = useTranslations('map');
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const markerRef = useRef<google.maps.Marker | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [lat, setLat] = useState(value.latitude?.toString() ?? '');
  const [lng, setLng] = useState(value.longitude?.toString() ?? '');

  // Dışarıdan gelen değer değişince alanları güncelle.
  useEffect(() => {
    setLat(value.latitude?.toString() ?? '');
    setLng(value.longitude?.toString() ?? '');
  }, [value.latitude, value.longitude]);

  const set = (la: number, ln: number) => {
    const r = (n: number) => Math.round(n * 1e7) / 1e7;
    onChangeRef.current({ latitude: r(la), longitude: r(ln) });
  };

  useEffect(() => {
    if (!KEY || !mapEl.current) return;
    let cancelled = false;
    // Anahtar bu alan adına izinli değilse Google bu fonksiyonu çağırır: kendi mesajımızı gösteririz.
    (window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => !cancelled && setFailed(true);
    loadMaps(locale)
      .then((maps) => {
        if (cancelled || !mapEl.current) return;
        const has = value.latitude !== null && value.longitude !== null;
        const center = has ? { lat: value.latitude!, lng: value.longitude! } : DEFAULT_CENTER;
        const map = new maps.Map(mapEl.current, { center, zoom: has ? 17 : 11, mapTypeControl: true, streetViewControl: false, fullscreenControl: true, clickableIcons: false });
        const marker = new maps.Marker({ map, position: has ? center : null, draggable: !disabled });
        marker.addListener('dragend', () => {
          const p = marker.getPosition();
          if (p) set(p.lat(), p.lng());
        });
        if (!disabled) map.addListener('click', (e: google.maps.MapMouseEvent) => e.latLng && set(e.latLng.lat(), e.latLng.lng()));
        mapRef.current = map;
        markerRef.current = marker;
        setReady(true);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
    // Harita bir kez kurulur; sonraki değişiklikler aşağıdaki etkiyle işarete yansır.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale, disabled]);

  useEffect(() => {
    const marker = markerRef.current;
    if (!ready || !marker) return;
    if (value.latitude === null || value.longitude === null) {
      marker.setPosition(null);
      return;
    }
    const p = { lat: value.latitude, lng: value.longitude };
    marker.setPosition(p);
    if (!mapRef.current?.getBounds()?.contains(p)) mapRef.current?.panTo(p);
  }, [ready, value.latitude, value.longitude]);

  const search = async () => {
    const q = query.trim() || addressHint?.trim();
    if (!q || !ready) return;
    setSearching(true);
    try {
      const geo = new google.maps.Geocoder();
      const res = await geo.geocode({ address: q, region: 'TR' });
      const loc = res.results[0]?.geometry.location;
      if (!loc) throw new Error();
      set(loc.lat(), loc.lng());
      mapRef.current?.setZoom(17);
      mapRef.current?.panTo(loc);
    } catch {
      toast.error(t('notFound'));
    } finally {
      setSearching(false);
    }
  };

  const useMine = () => {
    if (!navigator.geolocation) return toast.error(t('locationDenied'));
    navigator.geolocation.getCurrentPosition(
      (p) => set(p.coords.latitude, p.coords.longitude),
      () => toast.error(t('locationDenied')),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };

  const commitManual = (la: string, ln: string) => {
    if (!la.trim() && !ln.trim()) return onChange({ latitude: null, longitude: null });
    const a = Number(la.replace(',', '.'));
    const b = Number(ln.replace(',', '.'));
    if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180) set(a, b);
  };

  const has = value.latitude !== null && value.longitude !== null;
  const showMap = KEY && !failed;

  return (
    <div className="flex flex-col gap-3">
      {showMap ? (
        <>
          {!disabled && (
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void search();
                    }
                  }}
                  placeholder={addressHint || t('searchPlaceholder')}
                  aria-label={t('searchAddress')}
                  className="ps-9"
                />
              </div>
              <Button variant="secondary" onClick={search} loading={searching} disabled={!ready}>
                {t('searchAddress')}
              </Button>
            </div>
          )}
          <div ref={mapEl} className="h-72 w-full overflow-hidden rounded-lg border border-line bg-canvas sm:h-80" />
          {!disabled && <p className="text-[0.8125rem] text-muted">{t('clickHint')}</p>}
        </>
      ) : (
        <Alert tone="brand">{failed ? t('loadFailed') : t('noKey')}</Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <Field label={t('latitude')}>
          {(id) => (
            <Input id={id} value={lat} disabled={disabled} inputMode="decimal" dir="ltr" placeholder="40.1885" onChange={(e) => setLat(e.target.value)} onBlur={() => commitManual(lat, lng)} />
          )}
        </Field>
        <Field label={t('longitude')}>
          {(id) => (
            <Input id={id} value={lng} disabled={disabled} inputMode="decimal" dir="ltr" placeholder="29.0610" onChange={(e) => setLng(e.target.value)} onBlur={() => commitManual(lat, lng)} />
          )}
        </Field>
        {!disabled && (
          <Button variant="secondary" onClick={useMine}>
            <Crosshair className="size-4" aria-hidden />
            {t('useMyLocation')}
          </Button>
        )}
      </div>
      {has && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <a href={mapsUrl(value.latitude!, value.longitude!)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-brand hover:underline">
            <MapPin className="size-4" aria-hidden />
            {t('openInMaps')}
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
          {!disabled && (
            <button type="button" onClick={() => onChange({ latitude: null, longitude: null })} className="inline-flex items-center gap-1 text-muted hover:text-danger">
              <X className="size-4" aria-hidden />
              {t('clear')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Salt okunur küçük harita (ilk konum kaydı penceresi): işaret + doğruluk dairesi. Google anahtarı yoksa ya da harita
 * yüklenemezse hiçbir şey çizmez (`onUnavailable`); çağıran koordinat + "Haritada aç" gösterir.
 */
export function MapPreview({ latitude, longitude, accuracy, locale, onUnavailable }: { latitude: number; longitude: number; accuracy: number; locale: string; onUnavailable?: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const parts = useRef<{ map: google.maps.Map; marker: google.maps.Marker; circle: google.maps.Circle } | null>(null);
  const [failed, setFailed] = useState(!KEY);
  const unavailable = useRef(onUnavailable);
  unavailable.current = onUnavailable;

  useEffect(() => {
    if (failed) unavailable.current?.();
  }, [failed]);

  useEffect(() => {
    if (!KEY || !el.current) return;
    let cancelled = false;
    loadMaps(locale)
      .then((maps) => {
        if (cancelled || !el.current) return;
        const center = { lat: latitude, lng: longitude };
        const map = new maps.Map(el.current, { center, zoom: 18, disableDefaultUI: true, gestureHandling: 'none', clickableIcons: false, keyboardShortcuts: false });
        const marker = new maps.Marker({ map, position: center });
        const circle = new maps.Circle({ map, center, radius: accuracy, strokeWeight: 1, strokeOpacity: 0.6, fillOpacity: 0.15 });
        parts.current = { map, marker, circle };
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
    // Harita bir kez kurulur; konum değiştikçe aşağıdaki etki günceller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale]);

  useEffect(() => {
    const p = parts.current;
    if (!p) return;
    const center = { lat: latitude, lng: longitude };
    p.marker.setPosition(center);
    p.circle.setCenter(center);
    p.circle.setRadius(accuracy);
    p.map.panTo(center);
  }, [latitude, longitude, accuracy]);

  if (failed) return null;
  return <div ref={el} className="h-40 w-full overflow-hidden rounded-xl bg-canvas" aria-hidden />;
}
