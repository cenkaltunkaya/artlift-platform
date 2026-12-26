import { redirect } from 'next/navigation';

/** 26.12.2026: Teklif takip artık `/quotes`. Eski adres (yer imi, bildirim, kayıtlı bağlantı) aynı süzgeçle oraya gider. */
const TABS: Record<string, [string, string]> = {
  pending: ['status', 'DRAFT'],
  sent: ['view', 'awaiting'],
  rejected: ['status', 'REJECTED'],
  cancelled: ['status', 'CANCELLED'],
  red: ['view', 'red'],
};

export default async function OldQuoteTrackingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const p = new URLSearchParams();
  const tab = typeof params.tab === 'string' ? TABS[params.tab] : undefined;
  if (tab) p.set(...tab);
  for (const k of ['type', 'q', 'sort']) if (typeof params[k] === 'string') p.set(k, params[k]);
  redirect(`/quotes${p.size ? `?${p}` : ''}`);
}
