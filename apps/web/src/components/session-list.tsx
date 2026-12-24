'use client';
import { Monitor, Smartphone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/misc';
import { useDate } from '@/lib/format';
import type { SessionRow } from '@/lib/types';

/** Tarayıcı bilgisinden kısa ve anlaşılır bir cihaz adı çıkarır. */
function deviceName(ua: string | null) {
  if (!ua) return null;
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : null;
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : null;
  return [br, os].filter(Boolean).join(' · ') || null;
}

/** `hideIp`: müşteri profilinde IP adresi gösterilmez (ekran-portal-15). */
export function SessionList({ sessions, action, hideIp = false }: { sessions: SessionRow[]; action?: (s: SessionRow) => ReactNode; hideIp?: boolean }) {
  const t = useTranslations('sessions');
  const d = useDate();
  if (!sessions.length) return <p className="text-sm text-muted">{t('none')}</p>;
  return (
    <ul className="divide-y divide-line">
      {sessions.map((s) => (
        <li key={s.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-canvas text-muted">
            {s.client === 'mobile' ? <Smartphone className="size-4.5" /> : <Monitor className="size-4.5" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
              {deviceName(s.userAgent) ?? t(s.client === 'mobile' ? 'mobileApp' : 'browser')}
              {s.current && <Badge tone="success">{t('current')}</Badge>}
            </p>
            <p className="text-[0.8125rem] text-muted">
              {t('lastActive', { date: d.dateTime(s.lastUsedAt) })}
              {s.ip && !hideIp && (
                <>
                  {' · '}
                  <span className="ltr-nums">{s.ip}</span>
                </>
              )}
            </p>
          </div>
          {action?.(s)}
        </li>
      ))}
    </ul>
  );
}
