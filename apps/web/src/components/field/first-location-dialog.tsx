'use client';
import { accurateEnough, BUILDING_LOCATION_HINT_AFTER_S, BUILDING_LOCATION_MAX_ACCURACY_M, type BuildingLocationRefType } from '@artlift/shared';
import { ExternalLink, Loader2, MapPin } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { MapPreview, mapsUrl } from '@/components/registry/location-picker';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Alert } from '@/components/ui/misc';
import { ApiError } from '@/lib/api';
import { submitAction } from '@/lib/field-actions';
import { useErrorText } from '@/lib/errors';

export type FirstLocationRequest = {
  building: { id: string; name: string };
  ref: { type: BuildingLocationRefType; id?: string };
};

type Fix = { latitude: number; longitude: number; accuracy: number; capturedAt: string };
type GeoState = 'waiting' | 'tracking' | 'denied' | 'unavailable';

/** API'nin `BUILDING_LOCATION_REQUIRED` hatasından pencere isteği (meta: buildingId, buildingName, ref). */
export function firstLocationFromError(e: unknown): FirstLocationRequest | null {
  if (!(e instanceof ApiError) || e.code !== 'BUILDING_LOCATION_REQUIRED') return null;
  const m = e.body.meta ?? {};
  const ref = (m.ref ?? {}) as { type?: string; id?: string };
  if (typeof m.buildingId !== 'string' || (ref.type !== 'maintenance' && ref.type !== 'fault' && ref.type !== 'workOrder')) return null;
  return { building: { id: m.buildingId, name: typeof m.buildingName === 'string' ? m.buildingName : '' }, ref: { type: ref.type, ...(ref.id ? { id: ref.id } : {}) } };
}

/**
 * İlk işlemde konum kaydı (gereksinimler "İlk işlemde konum kaydı"). Kapatılamaz: yalnız "Konumu kaydet" ve "Vazgeç".
 * Konum `watchPosition` ile sürekli alınır, en iyi (en küçük doğruluk yarıçaplı) okuma tutulur; ≤ 50 m olunca kaydet
 * açılır. 30 sn'de yeterli doğruluk gelmezse "açık alana çıkın" uyarısı. Kayıt sunucuda yine denetlenir.
 */
export function FirstLocationDialog({ request, onSaved, onCancel }: { request: FirstLocationRequest | null; onSaved: () => void; onCancel: () => void }) {
  const t = useTranslations('firstLocation');
  const to = useTranslations('offline');
  const locale = useLocale();
  const errorText = useErrorText();
  const [fix, setFix] = useState<Fix | null>(null);
  const [geo, setGeo] = useState<GeoState>('waiting');
  const [slow, setSlow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noMap, setNoMap] = useState(false);
  const open = !!request;
  const best = useRef<Fix | null>(null);

  useEffect(() => {
    if (!open) return;
    best.current = null;
    setFix(null);
    setGeo('waiting');
    setSlow(false);
    setError(null);
    if (!('geolocation' in navigator)) {
      setGeo('unavailable');
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        const f: Fix = { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy, capturedAt: new Date(p.timestamp || Date.now()).toISOString() };
        // Daha iyi (ya da ilk) okuma tutulur; kötüleşen okuma iyi okumayı silmez.
        if (!best.current || f.accuracy <= best.current.accuracy) {
          best.current = f;
          setFix(f);
        }
        setGeo('tracking');
      },
      (err) => setGeo(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 60_000 },
    );
    const timer = window.setTimeout(() => setSlow(true), BUILDING_LOCATION_HINT_AFTER_S * 1000);
    return () => {
      navigator.geolocation.clearWatch(id);
      window.clearTimeout(timer);
    };
  }, [open]);

  const good = !!fix && accurateEnough(fix.accuracy);

  const save = async () => {
    if (!request || !fix || !good) return;
    setSaving(true);
    setError(null);
    try {
      // Çekim yoksa konum kaydı telefonda bekler (tekil kimlikle); işlem beklemeden sürer.
      const r = await submitAction({
        kind: 'firstLocation',
        path: `/field/buildings/${request.building.id}/location`,
        body: { latitude: fix.latitude, longitude: fix.longitude, accuracy: fix.accuracy, source: 'LIVE', capturedAt: fix.capturedAt, ref: request.ref },
        label: request.building.name,
        refId: request.building.id,
      });
      toast[r.queued ? 'warning' : 'success'](r.queued ? to('queued') : t('saved'));
      onSaved();
    } catch (e) {
      // Başkası az önce kaydettiyse binanın konumu artık var: işlem devam eder.
      if (e instanceof ApiError && e.code === 'LOCATION_ALREADY_SET') return onSaved();
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  const max = BUILDING_LOCATION_MAX_ACCURACY_M;
  return (
    <Dialog
      open={open}
      onOpenChange={() => undefined}
      dismissible={false}
      icon={<MapPin />}
      title={t('title')}
      description={t('text', { building: request?.building.name ?? '' })}
      footer={
        <>
          <Button variant="ghost" className="h-12" onClick={onCancel} disabled={saving} data-testid="first-location-cancel">
            {t('cancel')}
          </Button>
          <Button className="h-12" onClick={() => void save()} disabled={!good || saving} data-testid="first-location-save">
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {saving ? t('saving') : t('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="first-location-dialog">
        {fix && !noMap && <MapPreview latitude={fix.latitude} longitude={fix.longitude} accuracy={fix.accuracy} locale={locale} onUnavailable={() => setNoMap(true)} />}
        {fix && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-3.5 py-2.5">
            <span className="font-mono text-sm text-ink" dir="ltr">
              {t('coords', { lat: fix.latitude.toFixed(6), lng: fix.longitude.toFixed(6) })}
            </span>
            <a href={mapsUrl(fix.latitude, fix.longitude)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-brand">
              <ExternalLink className="size-3.5" aria-hidden />
              {t('openInMaps')}
            </a>
          </div>
        )}
        <div aria-live="polite" className="flex flex-col gap-2">
          {geo === 'denied' ? (
            <Alert>{t('denied')}</Alert>
          ) : geo === 'unavailable' && !fix ? (
            <Alert>{t('unavailable')}</Alert>
          ) : !fix ? (
            <Alert tone="brand">
              <span className="flex items-center gap-2">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                {t('waiting')}
              </span>
            </Alert>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${good ? 'bg-success' : 'bg-warning'}`} />
                <span className="text-sm font-medium text-ink" data-testid="first-location-accuracy">
                  {t('accuracy', { meters: Math.round(fix.accuracy) })}
                </span>
              </div>
              {good ? (
                <Alert tone="success">{t('good', { max })}</Alert>
              ) : (
                <Alert tone="brand">
                  <span className="flex items-center gap-2">
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                    {t('improving')} {t('needBetter', { max })}
                  </span>
                </Alert>
              )}
            </>
          )}
          {slow && !good && geo !== 'denied' && (
            <Alert tone="warning">
              <span data-testid="first-location-hint">{t('hint')}</span>
            </Alert>
          )}
          {error && <Alert>{error}</Alert>}
        </div>
      </div>
    </Dialog>
  );
}
