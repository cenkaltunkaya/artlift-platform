'use client';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronDown, Download, FileX2, Minus, Phone, Printer, TriangleAlert, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { use, useEffect, useState, type ReactNode } from 'react';
import { CompanyFooter } from '@/components/company-footer';
import { useBranding } from '@/components/auth-shell';
import { ApiError, api } from '@/lib/api';
import { useBrandColor } from '@/lib/brand';
import { cn } from '@/lib/cn';

type CheckResult = 'OK' | 'FAULT' | 'NA';
type Tone = 'ok' | 'warn' | 'bad' | 'muted';
type Section =
  | { type: 'checklist'; title: string; summary: string; groups: { title: string; items: { title: string; result: CheckResult }[] }[]; legend: Record<CheckResult, string> }
  | { type: 'list'; title: string; tone?: Tone; items: { text: string; extra?: string; tone?: Tone }[]; empty?: string; screenOnly?: boolean }
  | { type: 'text'; title: string; body: string }
  | { type: 'pairs'; title?: string; items: { label: string; value: string }[] }
  | { type: 'signatures'; items: { label: string; name: string; image: string | null; missing: string | null }[] };
type FormView = {
  kind: 'maintenance' | 'fault' | 'workOrder' | 'receipt';
  title: string;
  number: string;
  subtitle: string;
  company: { name: string; phone: string; email: string; address: string; taxOffice?: string; taxNumber?: string; color: string; hasLogo: boolean };
  highlight: { label: string; value: string; tone: Tone } | null;
  banner: string | null;
  facts: { label: string; value: string }[];
  sections: Section[];
  footer: string;
  sample?: boolean;
};

const TONE_TEXT: Record<Tone, string> = { ok: 'text-success', warn: 'text-warning', bad: 'text-danger', muted: 'text-muted' };
const TONE_BG: Record<Tone, string> = { ok: 'bg-success-soft text-success', warn: 'bg-warning-soft text-warning', bad: 'bg-danger-soft text-danger', muted: 'bg-canvas text-muted' };

/**
 * SMS/e-postayla giden form bağlantısı (/f/<anahtar> → /belge/<anahtar>). Oturum gerekmez.
 * Telefonda okunur belge; "Yazdır" sayfayı A4 kâğıda kurumsal düzende basar, "PDF" A4 PDF'i indirir
 * (Cenk 23.12.2026). Belge her zaman açık renkte (kâğıt gibi) görünür.
 */
export default function FormLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const t = useTranslations('formLink');
  const branding = useBranding();
  const q = useQuery({ queryKey: ['form-link', token], queryFn: () => api<FormView>(`/public/forms/${encodeURIComponent(token)}/view`), retry: false });
  const v = q.data;
  useBrandColor(v?.company.color ?? branding.data?.primaryColor);
  useEffect(() => {
    if (v) document.title = `${v.title} ${v.number} · ${v.company.name}`;
  }, [v]);
  const pdfUrl = `/api/v1/public/forms/${encodeURIComponent(token)}/pdf`;
  const logo = branding.data?.logoUrl;
  const companyName = v?.company.name ?? branding.data?.name ?? '';

  if (q.isLoading)
    return (
      <Paper>
        <div className="mx-auto max-w-3xl px-4 py-10" role="status" aria-label={t('loading')}>
          <div className="h-10 w-40 animate-pulse rounded-lg bg-line" />
          <div className="mt-6 h-64 animate-pulse rounded-2xl bg-line/60" />
        </div>
      </Paper>
    );

  if (!v) {
    const missing = q.error instanceof ApiError && q.error.status === 404;
    // guvenlik-21: bağlantı belge tarihinden 12 ay sonra kapanır.
    const expired = q.error instanceof ApiError && q.error.status === 410;
    return (
      <Paper>
        <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-6 py-12 text-center">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt={companyName} className="mb-8 h-12 w-auto max-w-56 object-contain" />
          ) : (
            companyName && <p className="mb-8 text-lg font-semibold">{companyName}</p>
          )}
          <span className="flex size-14 items-center justify-center rounded-2xl bg-canvas text-muted">
            <FileX2 className="size-7" aria-hidden />
          </span>
          <h1 className="mt-5 text-xl font-semibold text-balance">{expired ? t('expiredTitle') : missing ? t('notFoundTitle') : t('errorTitle')}</h1>
          <p className="mt-2 text-[15px] text-pretty text-muted">{expired ? t('expiredText') : missing ? t('notFoundText') : t('errorText')}</p>
          {!missing && (
            <button type="button" onClick={() => void q.refetch()} className="mt-6 h-11 rounded-xl border border-line px-5 text-[15px] font-medium">
              {t('retry')}
            </button>
          )}
          {/* ekran-portal-19: belge açılmadıysa müşteri firmayı tek dokunuşla arayabilsin. */}
          <CompanyFooter className="mt-8" />
        </div>
      </Paper>
    );
  }

  return (
    <Paper>
      {/* Üst çubuk: firma + yazdır/PDF. Kâğıda basılmaz. */}
      <header className="sticky top-0 z-10 border-b border-line bg-surface/95 backdrop-blur print:hidden">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-3 px-4 pt-[env(safe-area-inset-top)]">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt={companyName} className="h-8 w-auto max-w-36 object-contain" />
          ) : (
            <span className="truncate text-[15px] font-semibold">{companyName}</span>
          )}
          <div className="ms-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex size-11 items-center justify-center rounded-xl text-ink transition-colors hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand"
              aria-label={t('print')}
              title={t('print')}
            >
              <Printer className="size-5" aria-hidden />
            </button>
            <a
              href={pdfUrl}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand px-4 text-[15px] font-medium text-on-brand transition-colors hover:bg-brand-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              <Download className="size-4" aria-hidden />
              {t('pdf')}
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-5 pb-12 sm:pt-8 print:max-w-none print:p-0">
        {v.sample && <p className="mb-4 rounded-xl bg-info-soft px-4 py-3 text-sm text-info print:hidden">{t('sample')}</p>}
        <article className="doc overflow-hidden rounded-2xl border border-line bg-surface shadow-sm print:rounded-none print:border-0 print:shadow-none">
          {/* Belge başlığı (kâğıtta PDF'le aynı ortak antet, marka-16): solda büyük logo, sağda firma adı ve en çok üç kısa
              satır; ince marka çizgisi; altında belge adı solda, numara ve dönem sağda. */}
          <div className="border-b-2 border-brand px-5 pt-5 pb-4 sm:px-7 sm:pt-6 print:border-0 print:px-0 print:pt-0 print:pb-2.5">
            <div className="hidden print:block">
              <div className="flex items-center justify-between gap-8 border-b border-brand pb-3">
                {logo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={logo} alt="" className="h-[20mm] w-auto max-w-[60mm] shrink-0 object-contain" />
                ) : (
                  <p className="max-w-[55%] border-s-[3px] border-brand ps-2.5 text-[16pt] leading-tight font-semibold">{v.company.name}</p>
                )}
                <div className="min-w-0 text-end">
                  {logo && <p className="text-[11.5pt] font-semibold">{v.company.name}</p>}
                  {[
                    v.company.address,
                    [v.company.phone, v.company.email].filter(Boolean).join('  ·  '),
                    [v.company.taxOffice && `${t('taxOffice')}: ${v.company.taxOffice}`, v.company.taxNumber && `${t('taxNumber')}: ${v.company.taxNumber}`].filter(Boolean).join('  ·  '),
                  ]
                    .filter(Boolean)
                    .map((line) => (
                      <p key={line} className="text-[8pt] leading-snug text-muted">
                        {line}
                      </p>
                    ))}
                </div>
              </div>
              <div className="flex items-end justify-between gap-6 pt-3">
                <p className="text-[15pt] leading-tight font-semibold uppercase" lang="tr">
                  {v.title}
                </p>
                <div className="shrink-0 text-end">
                  <p className="text-[9pt] font-semibold tabular-nums">{v.number}</p>
                  <p className="text-[8.5pt] text-muted">{v.subtitle}</p>
                </div>
              </div>
            </div>
            <div className="print:hidden">
              <p className="text-[13px] font-medium tracking-wide text-brand uppercase" lang="tr">
                {v.title}
              </p>
              <h1 className="mt-1 text-2xl font-semibold tabular-nums">{v.number}</h1>
              <p className="mt-0.5 text-sm text-muted">{v.subtitle}</p>
            </div>
          </div>

          {v.banner && (
            <p className="flex items-center gap-2 bg-danger-soft px-5 py-3 text-[15px] font-semibold text-danger sm:px-7">
              <TriangleAlert className="size-5 shrink-0" aria-hidden />
              {v.banner}
            </p>
          )}
          {v.highlight && (
            <div className={cn('flex items-center justify-between gap-3 px-5 py-4 sm:px-7 print:mt-2 print:rounded-md print:px-3 print:py-1.5', TONE_BG[v.highlight.tone])}>
              <span className="text-sm font-medium opacity-80 print:text-[8.5pt]">{v.highlight.label}</span>
              <span className={cn('text-end font-semibold tabular-nums', v.kind === 'receipt' ? 'text-2xl print:text-[14pt]' : 'text-[17px] print:text-[10pt]', v.banner && 'line-through')}>{v.highlight.value}</span>
            </div>
          )}

          <dl className="grid grid-cols-2 gap-x-4 gap-y-3.5 px-5 py-5 sm:grid-cols-4 sm:px-7 print:grid-cols-4 print:gap-y-1.5 print:px-0 print:py-2.5">
            {v.facts.map((f) => (
              <div key={f.label} className={cn('min-w-0', f.value.length > 28 && 'col-span-2')}>
                <dt className="text-[12px] text-muted print:text-[7.5pt]">{f.label}</dt>
                <dd className="mt-0.5 text-[15px] font-medium wrap-anywhere print:text-[9pt]">{f.value}</dd>
              </div>
            ))}
          </dl>

          {v.sections.map((s, i) => (
            <SectionView key={i} s={s} />
          ))}

          <p className="border-t border-line px-5 py-4 text-center text-[12px] text-muted sm:px-7 print:px-0 print:py-2 print:text-[7pt]">{v.footer}</p>
        </article>

        {(v.company.phone || v.company.email) && (
          <div className="mt-6 flex flex-col items-center gap-1 text-center text-sm text-muted print:hidden">
            <p className="font-medium text-ink">{v.company.name}</p>
            {v.company.phone && (
              <a href={`tel:${v.company.phone.replace(/\s+/g, '')}`} className="inline-flex h-11 items-center gap-2 font-medium text-brand">
                <Phone className="size-4" aria-hidden />
                <span dir="ltr">{v.company.phone}</span>
              </a>
            )}
            {v.company.address && <p>{v.company.address}</p>}
          </div>
        )}
      </main>
    </Paper>
  );
}

/** Belge her temada açık renk (kâğıt). */
function Paper({ children }: { children: ReactNode }) {
  return <div className="doc-paper min-h-dvh bg-canvas text-ink print:bg-white">{children}</div>;
}

function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2.5 flex items-baseline justify-between gap-3">
      <h2 className="text-[15px] font-semibold print:text-[10pt]">{children}</h2>
      {aside}
    </div>
  );
}

function SectionView({ s }: { s: Section }) {
  const wrap = 'border-t border-line px-5 py-5 sm:px-7 print:px-0 print:py-2.5';
  switch (s.type) {
    case 'text':
      return (
        <section className={wrap}>
          <SectionTitle>{s.title}</SectionTitle>
          <p className="text-[15px] leading-relaxed whitespace-pre-line print:text-[9pt]">{s.body}</p>
        </section>
      );
    case 'pairs':
      return (
        <section className={wrap}>
          {s.title && <SectionTitle>{s.title}</SectionTitle>}
          <dl className="grid grid-cols-2 gap-4">
            {s.items.map((p) => (
              <div key={p.label}>
                <dt className="text-[12px] text-muted print:text-[7.5pt]">{p.label}</dt>
                <dd className="mt-0.5 text-[15px] font-medium print:text-[9pt]">{p.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      );
    case 'list':
      return (
        <section className={cn(wrap, s.screenOnly && 'print:hidden')}>
          <SectionTitle>{s.title}</SectionTitle>
          {s.items.length === 0 ? (
            <p className="text-[15px] text-muted print:text-[9pt]">{s.empty}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {s.items.map((it, i) => (
                <li key={i} className="flex items-start gap-3 py-2 first:pt-0 last:pb-0 print:py-1">
                  {(it.tone ?? s.tone) && <Dot tone={(it.tone ?? s.tone)!} />}
                  <span className={cn('min-w-0 flex-1 text-[15px] print:text-[9pt]', (it.tone ?? s.tone) === 'bad' && 'text-danger')}>{it.text}</span>
                  {it.extra && <span className="shrink-0 text-end text-[13px] text-muted print:text-[8pt]">{it.extra}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      );
    case 'checklist':
      return <Checklist s={s} wrap={wrap} />;
    case 'signatures':
      return (
        <section className={cn(wrap, 'grid grid-cols-2 gap-3 print:break-inside-avoid')}>
          {s.items.map((g) => (
            <div key={g.label} className="flex min-h-32 flex-col rounded-xl border border-line p-3 print:min-h-[22mm] print:rounded-md print:p-2">
              <p className="text-[12px] text-muted print:text-[7.5pt]">{g.label}</p>
              <div className="flex flex-1 items-center">
                {g.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={g.image} alt="" className="max-h-16 w-auto max-w-full object-contain print:max-h-[12mm]" />
                ) : g.missing ? (
                  <p className="text-[13px] font-medium text-warning print:text-[8.5pt]">{g.missing}</p>
                ) : null}
              </div>
              <p className="text-[14px] font-semibold print:text-[9pt]">{g.name}</p>
            </div>
          ))}
        </section>
      );
  }
}

function Dot({ tone }: { tone: Tone }) {
  const Icon = tone === 'ok' ? Check : tone === 'bad' ? X : tone === 'warn' ? TriangleAlert : Minus;
  return (
    <span aria-hidden className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full print:mt-[1pt] print:size-[9pt]', TONE_BG[tone])}>
      <Icon className="size-3 print:size-[6pt]" strokeWidth={3} />
    </span>
  );
}

const RESULT_TONE: Record<CheckResult, Tone> = { OK: 'ok', FAULT: 'bad', NA: 'muted' };

/** Kontrol listesi: gruplar kapalı gelir, biri açılınca diğeri kapanır; kâğıtta hepsi açık, iki sütun. */
function Checklist({ s, wrap }: { s: Extract<Section, { type: 'checklist' }>; wrap: string }) {
  const t = useTranslations('formLink');
  const [open, setOpen] = useState<number | null>(null);
  return (
    <section className={wrap}>
      <SectionTitle aside={<span className="text-[13px] text-muted print:text-[8pt]">{s.summary}</span>}>{s.title}</SectionTitle>
      <div className="flex flex-col gap-2 print:block print:columns-2 print:gap-6">
        {s.groups.map((g, i) => {
          const bad = g.items.filter((x) => x.result === 'FAULT').length;
          const ok = g.items.filter((x) => x.result === 'OK').length;
          const isOpen = open === i;
          return (
            <div key={g.title} className={cn('rounded-xl border border-line print:mb-1.5 print:break-inside-avoid print:rounded-none print:border-0', isOpen && 'border-brand/50')}>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : i)}
                className="flex min-h-12 w-full items-center gap-3 px-3.5 py-2.5 text-start print:hidden"
              >
                <span className="min-w-0 flex-1 text-[15px] font-medium">{g.title}</span>
                <span className={cn('shrink-0 text-[13px] tabular-nums', bad ? 'font-semibold text-danger' : 'text-muted')}>
                  {bad ? t('faultCount', { count: bad }) : ok ? `${ok}/${g.items.length}` : s.legend.NA}
                </span>
                <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform', isOpen && 'rotate-180 text-brand')} aria-hidden />
              </button>
              <p className="hidden bg-canvas px-1.5 py-0.5 text-[8pt] font-semibold print:block">{g.title}</p>
              <ul className={cn('border-t border-line px-3.5 py-2 print:block print:border-0 print:px-1.5 print:py-0.5', !isOpen && 'hidden')}>
                {g.items.map((it) => (
                  <li key={it.title} className="flex items-start gap-2.5 py-1.5 print:gap-1.5 print:py-0">
                    <Dot tone={RESULT_TONE[it.result]} />
                    <span className={cn('min-w-0 flex-1 text-[14px] print:text-[7.5pt] print:leading-[10pt]', it.result === 'FAULT' && 'font-medium text-danger', it.result === 'NA' && 'text-muted')}>{it.title}</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted print:text-[7pt]">
        {(['OK', 'FAULT', 'NA'] as const).map((r) => (
          <span key={r} className="inline-flex items-center gap-1.5">
            <Dot tone={RESULT_TONE[r]} />
            {s.legend[r]}
          </span>
        ))}
      </p>
    </section>
  );
}
