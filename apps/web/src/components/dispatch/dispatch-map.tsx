'use client';
import { DESIGN_TOKENS } from '@artlift/shared';
import { useEffect, useRef, useState } from 'react';
import { Alert } from '@/components/ui/misc';
import { DEFAULT_CENTER, hasMapsKey, loadMaps } from '@/components/registry/location-picker';

const T = DESIGN_TOKENS.light;
/**
 * İşaret renkleri (lejant da bunları kullanır): ortak tasarım belirteçlerinden (marka-06). Harita rengi CSS değişkeni
 * okuyamadığı için değerler `DESIGN_TOKENS`'tan alınır. Mahsur kırmızı (danger), acil turuncu (warning), normal sarı,
 * bakım mavi-gri (info), teknisyen yeşil (success; üstündeki beyaz harf 5:1).
 */
export const DISPATCH_COLORS = {
  TRAPPED: T.danger,
  URGENT: T.warning,
  NORMAL: DESIGN_TOKENS.label.YELLOW,
  MAINTENANCE: T.info,
  TECH: T.success,
} as const;
export type MapPointKind = keyof typeof DISPATCH_COLORS;

export type MapPoint = {
  id: string;
  kind: MapPointKind;
  lat: number;
  lng: number;
  title: string;
  lines: string[];
  href?: string;
  linkLabel?: string;
  /** Verilirse bilgi penceresinde "Teknisyene ata" düğmesi (ikinci adım). */
  assignLabel?: string;
  /** Teknisyen dairesindeki baş harfler. */
  initials?: string;
};

/** Çizim sırası: mahsur en üstte. */
const Z: Record<MapPointKind, number> = { TRAPPED: 50, URGENT: 40, TECH: 35, NORMAL: 30, MAINTENANCE: 20 };

function icon(maps: typeof google.maps, p: MapPoint, selected: boolean): google.maps.Symbol {
  const base = p.kind === 'TECH' ? 13 : 9;
  return {
    path: maps.SymbolPath.CIRCLE,
    scale: selected ? base + 5 : base,
    fillColor: DISPATCH_COLORS[p.kind],
    fillOpacity: 1,
    strokeColor: selected ? T.ink : '#ffffff',
    strokeWeight: selected ? 3 : 2,
    ...(p.kind === 'TECH' ? { labelOrigin: new maps.Point(0, 0) } : {}),
  };
}

/** Bilgi penceresinin içeriği: metinler DOM düğümü olarak (kullanıcı verisi HTML olarak yorumlanmaz). */
function infoContent(p: MapPoint, onAssign: (id: string) => void) {
  const root = document.createElement('div');
  root.style.cssText = `font: 14px/1.4 var(--font-sans); color: ${T.ink}; max-inline-size: 240px`;
  const title = document.createElement('strong');
  title.textContent = p.title;
  root.appendChild(title);
  for (const l of p.lines) {
    const d = document.createElement('div');
    d.textContent = l;
    root.appendChild(d);
  }
  if (p.href && p.linkLabel) {
    const a = document.createElement('a');
    a.href = p.href;
    a.textContent = p.linkLabel;
    a.style.cssText = `display: inline-block; margin-block-start: 6px; color: ${T.info}; font-weight: 600`;
    root.appendChild(a);
  }
  if (p.assignLabel) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = p.assignLabel;
    btn.style.cssText = 'display: block; margin-block-start: 8px; padding: 6px 10px; border-radius: 8px; background: var(--color-brand); color: var(--color-on-brand); font-weight: 600; border: 0; cursor: pointer';
    btn.addEventListener('click', () => onAssign(p.id));
    root.appendChild(btn);
  }
  return root;
}

/**
 * Dağıtım panosunun haritası (işarete basınca bilgi penceresi; verilebilir işte "Teknisyene ata"). Konum seçicideki yükleyiciyle aynı Google Haritalar betiği. Anahtar yoksa
 * ya da harita yüklenemezse bilgi kutusu gösterir; sayfanın geri kalanı çalışır. `selectedId` değişince harita oraya
 * gider, işaret büyür ve bilgi penceresi açılır.
 */
export function DispatchMap({
  points,
  selectedId,
  onSelect,
  onAssign,
  locale,
  visible,
  noKeyText,
  failedText,
}: {
  points: MapPoint[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Bilgi penceresindeki "Teknisyene ata". */
  onAssign: (id: string) => void;
  locale: string;
  /** Telefonda harita sekmesi açılınca true: gizliyken kurulan harita yeniden sığdırılır. */
  visible: boolean;
  noKeyText: string;
  failedText: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const infoRef = useRef<google.maps.InfoWindow | null>(null);
  const markers = useRef(new Map<string, { marker: google.maps.Marker; point: MapPoint }>());
  const fitted = useRef(false);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onAssignRef = useRef(onAssign);
  onAssignRef.current = onAssign;
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const key = hasMapsKey();

  useEffect(() => {
    if (!key || !el.current) return;
    let cancelled = false;
    (window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => !cancelled && setFailed(true);
    loadMaps(locale)
      .then((maps) => {
        if (cancelled || !el.current) return;
        mapRef.current = new maps.Map(el.current, { center: DEFAULT_CENTER, zoom: 11, mapTypeControl: false, streetViewControl: false, fullscreenControl: true, clickableIcons: false });
        infoRef.current = new maps.InfoWindow();
        setReady(true);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [key, locale]);

  const fit = () => {
    const map = mapRef.current;
    if (!map || !markers.current.size) return;
    const bounds = new google.maps.LatLngBounds();
    for (const { point } of markers.current.values()) bounds.extend({ lat: point.lat, lng: point.lng });
    if (markers.current.size === 1) {
      map.setCenter(bounds.getCenter());
      map.setZoom(15);
    } else map.fitBounds(bounds, 48);
  };

  // İşaretleri verilerle eşitle (dakikada bir yenilenir; var olan işaret yerinde güncellenir).
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const seen = new Set<string>();
    for (const p of points) {
      seen.add(p.id);
      const cur = markers.current.get(p.id);
      const opts: google.maps.MarkerOptions = {
        position: { lat: p.lat, lng: p.lng },
        title: p.title,
        icon: icon(google.maps, p, p.id === selectedId),
        zIndex: Z[p.kind] + (p.id === selectedId ? 100 : 0),
        label: p.initials ? { text: p.initials, color: '#ffffff', fontSize: '11px', fontWeight: '700' } : null,
      };
      if (cur) {
        cur.marker.setOptions(opts);
        cur.point = p;
      } else {
        const marker = new google.maps.Marker({ ...opts, map });
        marker.addListener('click', () => onSelectRef.current(p.id));
        markers.current.set(p.id, { marker, point: p });
      }
    }
    for (const [id, m] of markers.current) {
      if (!seen.has(id)) {
        m.marker.setMap(null);
        markers.current.delete(id);
      }
    }
    if (!fitted.current && markers.current.size) {
      fitted.current = true;
      fit();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, points, selectedId]);

  // Seçilen işarete git ve bilgi penceresini aç.
  useEffect(() => {
    const map = mapRef.current;
    const info = infoRef.current;
    if (!ready || !map || !info) return;
    const m = selectedId ? markers.current.get(selectedId) : undefined;
    if (!m) {
      info.close();
      return;
    }
    map.panTo({ lat: m.point.lat, lng: m.point.lng });
    if ((map.getZoom() ?? 0) < 14) map.setZoom(15);
    info.setContent(infoContent(m.point, (id) => onAssignRef.current(id)));
    info.open({ map, anchor: m.marker });
  }, [ready, selectedId, visible]);

  // Gizli sekmede kurulan harita görünür olunca sığdırılır.
  useEffect(() => {
    if (visible && ready && !selectedId) fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, ready]);

  if (!key || failed)
    return (
      <div data-testid="dispatch-map-info">
        <Alert tone="brand">{failed ? failedText : noKeyText}</Alert>
      </div>
    );
  return <div ref={el} data-testid="dispatch-map" className="h-[65dvh] w-full overflow-hidden rounded-xl bg-canvas md:max-xl:h-80 xl:h-[calc(100dvh-15rem)]" />;
}
