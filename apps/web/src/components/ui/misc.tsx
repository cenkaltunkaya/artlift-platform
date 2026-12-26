import { useHideTabBar } from '@/lib/immersive';
import Link from 'next/link';
import { Children, useId, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/cn';
import { ArrowLeft, ArrowRight, ChevronDown, Ellipsis, X } from 'lucide-react';
import { useAccordionItem, useAccordionSection, useFormSteps, useStepSection } from './accordion';
import { buttonClass } from './button';
import { LoadError } from './load-error';
import { Menu, MenuContent, MenuItem, MenuTrigger } from './menu';
import { useFailedQueries } from '@/lib/failed-queries';
import { usePinBand } from '@/lib/pin-band';

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('min-w-0 rounded-xl border border-line bg-surface', className)} {...rest} />;
}

export function CardHeader({
  title,
  description,
  actions,
  icon,
  summary,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Başlığın önündeki küçük marka renkli ikon; kartın konusunu bir bakışta anlatır. */
  icon?: ReactNode;
  /** Akordeonda kart kapalıyken açıklamanın yerinde gösterilen kısa özet (ör. "3 bina", bakiye). */
  summary?: ReactNode;
}) {
  const acc = useAccordionItem();
  const compact = !!acc?.compact;
  const folded = compact && !acc?.open;
  const desc = folded ? undefined : acc && !acc.open && summary !== undefined && summary !== null && summary !== false ? summary : description;
  if (acc?.separate) {
    // İki ayrı satır: dokununca açılan başlık ve (kart açıkken) işlemler. Kapalıyken ikinci satırı akordeon gizler.
    return (
      <>
        <div className="relative flex min-h-16 cursor-pointer items-center gap-3 border-b border-line px-4 py-2.5 select-none">
          <button
            type="button"
            aria-expanded={acc.open}
            aria-controls={acc.controls}
            onClick={acc.toggle}
            className="absolute inset-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            <span className="sr-only">{title}</span>
          </button>
          {icon && (
            <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-4.5">
              {icon}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">{title}</h2>
            {desc && <div className="text-sm text-muted">{desc}</div>}
          </div>
          <ChevronDown aria-hidden className={cn('pointer-events-none size-5 shrink-0 text-muted transition-transform', acc.open && 'rotate-180 text-brand')} />
        </div>
        {actions && (
          <div
            data-testid="card-actions"
            className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 empty:hidden [&>a]:h-11 [&>button]:h-11 max-sm:[&>a]:flex-1 max-sm:[&>button]:flex-1"
          >
            {actions}
          </div>
        )}
      </>
    );
  }
  return (
    <div className={cn('flex justify-between gap-3 border-b border-line', compact ? 'min-h-11 items-center px-3 py-1 sm:px-4' : 'items-start px-5 py-4', acc ? 'relative cursor-pointer select-none pe-12 max-sm:flex-wrap max-sm:gap-y-2' : 'flex-wrap')}>
      {acc && (
        <button
          type="button"
          aria-expanded={acc.open}
          aria-controls={acc.controls}
          onClick={acc.toggle}
          className="absolute inset-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          <span className="sr-only">{title}</span>
        </button>
      )}
      <div className={cn('flex min-w-0 gap-3', compact ? 'items-center' : 'items-start', acc ? 'flex-1 max-sm:min-w-[45%]' : 'max-sm:min-w-[45%] max-sm:flex-1')}>
        {icon && (
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-4">
            {icon}
          </span>
        )}
        <div className={cn('min-w-0', icon && !desc && 'self-center')}>
          <h2 className={cn('text-base', folded ? 'font-medium' : 'font-semibold')}>{title}</h2>
          {desc && <div className="mt-0.5 text-sm text-muted">{desc}</div>}
        </div>
      </div>
      {/*
        Akordeonda düğmeler sığıyorsa başlık satırında kalır, sığmazsa alt satıra iner; ok hep sağ üstte (Cenk 20.12:
        "Bina ekle" gibi düğmeler kartı uzatmasın). Düğmeler kart kapalıyken de çalışır.
      */}
      {actions && !folded && <div className={cn('flex items-center gap-2', acc && 'relative z-10 max-sm:ms-auto max-sm:flex-wrap')}>{actions}</div>}
      {acc && (
        <ChevronDown
          aria-hidden
          className={cn(
            'pointer-events-none absolute size-5 text-muted transition-transform',
            compact ? 'end-3 sm:end-4' : 'end-5',
            compact ? 'top-3' : icon ? 'top-[1.375rem]' : 'top-[1.0625rem]',
            acc.open && 'rotate-180 text-brand',
          )}
        />
      )}
    </div>
  );
}

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger';
const tones: Record<Tone, string> = {
  neutral: 'bg-canvas text-muted ring-line',
  // Rozetlerde "brand" tonu süreçteki durumdur: firma renginden bağımsız (bkz. --color-info).
  brand: 'bg-info-soft text-info ring-info/20',
  success: 'bg-success-soft text-success ring-success/20',
  warning: 'bg-warning-soft text-warning ring-warning/20',
  danger: 'bg-danger-soft text-danger ring-danger/20',
};

export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs font-medium whitespace-nowrap ring-1 ring-inset', tones[tone], className)}>
      {children}
    </span>
  );
}

/**
 * Sayfa başlığı: ana sayfadaki karşılama alanıyla aynı koyu bant (Cenk 17.12: "her sayfada üstte aynı yerde dursun").
 * Solda sayfanın adı, sağda her zaman "Ana sayfa" ve o sayfaya özel hızlı işlemler. Uyarılar bu bandın altında kalır.
 */
/** Üst banttaki özet sayı: dokununca listeyi o süzgeçle açar (Cenk 18.12: "Ana sayfa" yerine sayfaya özel sekmeler ve sayılar). */
export type BandStat = {
  key: string;
  label: ReactNode;
  value: ReactNode;
  /** Renkli nokta; `danger` ve `alert` birlikteyse çip kırmızı yanar. */
  tone?: 'danger' | 'warning' | 'success' | 'brand' | 'neutral';
  /** Noktanın rengi tasarım belirtecinden ayrıca verilecekse (ör. takvimde iş türü rengi); `tone` yine verilir. */
  dot?: string;
  alert?: boolean;
  active?: boolean;
  /** Seçiliyken köşede küçük çarpı: yeniden dokununca süzgecin kalkacağı anlaşılır. */
  clearable?: boolean;
  onClick?: () => void;
  href?: string;
  /** 0-100: sayının yanında ince ilerleme çubuğu (ör. bakım tamamlanma yüzdesi). */
  progress?: number;
};

const bandDot: Record<NonNullable<BandStat['tone']>, string> = {
  danger: 'bg-danger',
  warning: 'bg-warning',
  success: 'bg-success',
  // Süreçteki durum (ör. "Devam eden"): firma renginden bağımsız; kırmızı firmada "acil" gibi okunmasın.
  brand: 'bg-info-bright',
  neutral: 'bg-white/40',
};

/**
 * Telefonda şeridin satır düzeni: kaç sayı varsa hepsi görünür, yana kaydırma yoktur (Cenk 26.12.2026). 4'e kadar tek satır,
 * fazlası en çok iki satır (5 = 3+2, 6 = 3+3, 7 = 4+3); uzun değerler (para) satırda ikişer durur ki kesilmesin.
 */
function stripRows(stats: BandStat[]): number[] {
  const n = stats.length;
  const long = stats.some((s) => typeof s.value === 'string' && s.value.length > 7);
  if (long && n > 2) return Array.from({ length: Math.ceil(n / 2) }, (_, i) => Math.min(2, n - i * 2));
  if (n <= 4) return [n];
  if (n <= 8) return [Math.ceil(n / 2), Math.floor(n / 2)];
  return Array.from({ length: Math.ceil(n / 4) }, (_, i) => Math.min(4, n - i * 4));
}

/**
 * Üst bandın sayıları. Telefon ve tablette bandın altına yapışık tek parça şerit (sayı üstte, adı altta, ince çizgilerle
 * bölünmüş; Cenk 26.12.2026, beş seçenekten 2 numara): kaydırılmaz, bütün sayılar tek ekranda. Bilgisayarda çip.
 */
function BandStats({ stats }: { stats: BandStat[] }) {
  const rows = stripRows(stats);
  const cells = rows.flatMap((n, row) => Array.from({ length: n }, (_, col) => ({ span: 12 / n, top: row > 0, start: col > 0 })));
  return (
    <div
      data-testid="page-header-stats"
      data-band-filters
      className="relative -mx-4 mt-2.5 -mb-3 grid grid-cols-12 border-t border-white/12 bg-white/[0.04] sm:-mx-6 sm:mt-3 sm:-mb-4 sm:flex md:max-xl:-mx-5 xl:mx-0 xl:mb-0 xl:flex-wrap xl:gap-2 xl:border-0 xl:bg-transparent"
    >
      {stats.map((s, i) => (
        <BandStatCell key={s.key} s={s} {...cells[i]!} />
      ))}
    </div>
  );
}

/** Bandın sayılarının altındaki ikinci seçim satırı (ör. Teklifler'de tür). */
export type BandTabs = { label: string; testId?: string; items: { key: string; label: string; /** Kısa yazının tam adı (ekran okuyucu). */ name?: string; active: boolean; onClick: () => void }[] };

/**
 * Sayı şeridine yapışık tek satır (Cenk 26.12.2026, üç seçenekten "Tek parça bant"): durum ve tür aynı bantta alt alta,
 * ikisi de seçilince beyaz; seçiliye yeniden dokununca kalkar. Yalnız telefon ve tablette; bilgisayarda sayfanın süzgeç
 * çubuğu gösterir. Üst boşluk, üstteki şeridin eksi alt boşluğunu kapatır.
 */
function BandTabsRow({ tabs }: { tabs: BandTabs }) {
  return (
    <div role="group" aria-label={tabs.label} data-testid={tabs.testId} data-band-filters className="relative -mx-4 mt-3 -mb-3 flex border-t border-white/12 bg-white/[0.04] sm:-mx-6 sm:mt-4 sm:-mb-4 md:max-xl:-mx-5 xl:hidden">
      {tabs.items.map((it, i) => (
        <button
          key={it.key}
          type="button"
          aria-pressed={it.active}
          aria-label={it.name}
          onClick={it.onClick}
          className={cn(
            'relative h-11 min-w-0 flex-auto border-white/12 px-0.5 text-sm font-medium tracking-tight whitespace-nowrap outline-offset-[-2px] transition-colors sm:flex-1',
            i > 0 && 'border-s',
            it.active ? 'bg-white text-night' : 'text-white/85 hover:bg-white/12 active:bg-white/12',
          )}
        >
          {it.label}
          {it.active && <X className="absolute end-1 top-1 size-3 text-night/60" aria-hidden />}
        </button>
      ))}
    </div>
  );
}

function BandStatCell({ s, span, top, start }: { s: BandStat; span: number; top: boolean; start: boolean }) {
  const hot = s.tone === 'danger' && s.alert;
  const cls = cn(
    'relative flex min-w-0 flex-col items-center justify-start gap-1 px-1 py-2 text-center outline-offset-[-2px] transition-colors sm:flex-1',
    'xl:h-9 xl:flex-none xl:shrink-0 xl:flex-row xl:gap-2.5 xl:rounded-lg xl:px-3 xl:py-0 xl:text-start xl:outline-offset-2 xl:ring-1 xl:ring-inset',
    'border-white/12 xl:border-0',
    top && 'max-sm:border-t',
    start ? 'border-s' : top && 'sm:border-s',
    s.active ? 'bg-white text-night xl:ring-white' : hot ? 'bg-danger/25 text-white hover:bg-danger/35 xl:ring-danger/60' : 'text-white xl:bg-white/[0.06] xl:ring-white/10',
    !s.active && (s.onClick || s.href) && !hot && 'hover:bg-white/12 active:bg-white/12',
  );
  const dot = (where: string) =>
    s.tone && <span aria-hidden className={cn('size-2 shrink-0 rounded-full', where, !s.dot && bandDot[s.tone], hot && 'animate-pulse')} style={s.dot ? { backgroundColor: s.dot } : undefined} />;
  const style = { gridColumn: `span ${span} / span ${span}` };
  const body = (
    <>
      {s.active && s.clearable && <X className="absolute end-1 top-1 size-3 text-night/60 xl:static xl:order-last xl:-ms-1 xl:size-3.5" aria-hidden />}
      <span className="flex items-center gap-1.5 text-lg leading-none font-semibold tabular-nums xl:text-base xl:leading-none">
        {dot('xl:hidden')}
        {s.value}
      </span>
      <span className={cn('flex items-center gap-1.5 text-xs leading-tight tracking-tight text-balance xl:text-sm xl:leading-tight xl:tracking-normal xl:whitespace-nowrap', s.active ? 'text-night/75' : 'text-white/75 xl:text-white/70')}>
        {dot('max-xl:hidden')}
        {s.label}
      </span>
      {s.progress !== undefined && (
        <span aria-hidden className={cn('block h-1 w-10 overflow-hidden rounded-full xl:h-1.5 xl:w-12', s.active ? 'bg-night/10' : 'bg-white/15')}>
          <span className="block h-full rounded-full bg-success" style={{ inlineSize: `${Math.max(0, Math.min(100, s.progress))}%` }} />
        </span>
      )}
    </>
  );
  if (s.href)
    return (
      <Link href={s.href} className={cls} style={style} aria-current={s.active ? 'true' : undefined}>
        {body}
      </Link>
    );
  if (s.onClick)
    return (
      <button type="button" onClick={s.onClick} aria-pressed={!!s.active} className={cls} style={style}>
        {body}
      </button>
    );
  return (
    <span className={cls} style={style}>
      {body}
    </span>
  );
}

/** Telefonda başlık satırında kalan işlemler: birincil düğme (`btn-primary`) ve `data-header-keep` verilenler. */
const KEEP = '.btn-primary, [data-header-keep]';

interface HeaderMenuItem {
  el: HTMLElement;
  label: string;
  icon?: string;
  disabled: boolean;
  /** Aç/kapa düğmesi (ör. "Konum zorunlu"): açıksa menüde onay işareti. */
  checked?: boolean;
}

/**
 * Telefonda gizlenen düğmeleri küçük menünün satırlarına çevirir (Cenk 26.12.2026: "aşağı doğru açılıyor, görüntüyü
 * bozuyor; küçük minik bir menü aç"). Düğmeler yerinde durur, satır gizli düğmeye basar: her sayfanın düğmesi, açtığı
 * pencere ve yetki kuralı olduğu gibi çalışır, sayfalarda ikinci bir liste tutulmaz.
 */
function headerMenuItems(root: HTMLElement | null): HeaderMenuItem[] {
  if (!root) return [];
  return [...root.children]
    .filter((c) => !c.matches(KEEP))
    .flatMap((c) => (c.matches('button, a[href]') ? [c] : [...c.querySelectorAll('button, a[href]')]) as HTMLElement[])
    .map((el) => ({
      el,
      label: el.textContent?.trim() || el.getAttribute('aria-label') || '',
      icon: el.querySelector('svg')?.outerHTML,
      disabled: el.matches(':disabled'),
      checked: el.getAttribute('role') === 'switch' ? el.getAttribute('aria-checked') === 'true' : undefined,
    }));
}

/**
 * Sayfa başlığı (koyu bant). Telefonda (Cenk 22.12 "liste üstü çok yer kaplıyor") en fazla iki ince satır:
 * 1) ikon + başlık + birincil işlem + "⋯" (diğer işlemler küçük açılır menüde; bant yerinden oynamaz),
 * 2) sayılar bandın altında tek parça şeritte, kaydırmasız (BandStats). Açıklama telefonda işlem/sayaç varsa gizlenir.
 * Masaüstü (24.12.2026 denetim, ekran-masaustu-saha-03: "bant ekranın üçte birini alıyor"): bant inceldi; sayaç varken
 * açıklama cümlesi gösterilmez (başlığın üzerine gelince ipucu olarak okunur), sayaç çipleri küçüldü. Liste ekranın üst
 * kısmında başlar.
 * Telefonda aşağı inince bant listeyle birlikte gizlenir, geri çekmeye başlayınca üst çubuğun altına iner (usePinBand).
 * Tablette (768-1279, denetim 24.12.2026 ekran-tablet-03) bant alçalır: açıklama sayaç varsa gizlenir, sayılar tek
 * satırlık şerittedir; böylece yatay tablette listenin ilk kayıtları ilk ekranda görünür. Masaüstü (1280+) görünümü değişmez.
 */
export function PageHeader({
  title,
  description,
  actions,
  icon,
  stats,
  statsPending,
  tabs,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** Düğmeler. Telefonda `btn-primary` ve `data-header-keep` olanlar görünür; diğerleri "Diğer işlemler" altında. */
  actions?: ReactNode;
  icon?: ReactNode;
  /** Sayfaya özel özet sayılar; telefonda kaydırmasız tek parça şerit olur. */
  stats?: BandStat[];
  /** Sayılar veri gelince belirecekse true: yerleri baştan ayrılır, veri gelince sayfa aşağı kaymaz (hiz-erisilebilirlik-07). */
  statsPending?: boolean;
  /** Sayıların altında ikinci seçim satırı (telefon ve tablet); `stats` ile birlikte verilir. */
  tabs?: BandTabs;
}) {
  const tc = useTranslations('common');
  const reserve = !stats?.length && !!statsPending;
  const hasStats = !!stats?.length || reserve;
  const [hasMore, setHasMore] = useState(false);
  const [items, setItems] = useState<HeaderMenuItem[]>([]);
  const actionsRef = useRef<HTMLDivElement>(null);
  const bandRef = useRef<HTMLElement>(null);
  usePinBand(bandRef, hasStats || !!actions);
  // Hangi düğmelerin "Diğer işlemler"e düştüğü yetkiye/sekmeye göre değişir: her çizimde DOM'dan sayılır.
  useLayoutEffect(() => {
    const more = headerMenuItems(actionsRef.current).length > 0;
    if (more !== hasMore) setHasMore(more);
  });
  return (
    <section ref={bandRef} data-page-header className="relative mb-6 overflow-hidden rounded-2xl bg-night px-4 py-3 text-white ring-white/10 max-sm:mb-3 sm:mb-4 sm:px-6 sm:py-4 md:max-xl:px-5 dark:ring-1 [.gap-6>&]:mb-0">
      <div aria-hidden className="pointer-events-none absolute -end-24 -top-32 size-80 rounded-full bg-brand/30 blur-3xl" />
      <div data-testid="page-header-row" className="relative flex flex-wrap items-center justify-between gap-x-1.5 max-sm:justify-start gap-y-2.5 sm:gap-x-4 sm:gap-y-3">
        <div className="flex min-w-0 items-center gap-2.5 max-sm:min-w-min max-sm:flex-1 max-sm:basis-0 sm:gap-4">
          {icon && (
            <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand text-on-brand shadow-sm shadow-black/30 sm:size-10 sm:rounded-xl [&>svg]:size-4 sm:[&>svg]:size-5">
              {icon}
            </span>
          )}
          <div className="min-w-0">
            <h1 title={hasStats && typeof description === 'string' ? description : undefined} className="title-record max-sm:line-clamp-2">
              {title}
            </h1>
            {/* Telefonda açıklama tek satır ve küçük (denetim 24.12.2026, ekran-telefon-19): başlık kartı alçalır, form ilk
                ekrandan başlar. Tamamen kaldırılmadı: bazı sayfalarda yönlendirme cümlesi taşıyor ("Önce cariyi seçin"). */}
            {description && <p className={cn('mt-0.5 line-clamp-2 max-w-2xl text-sm text-white/60 max-sm:line-clamp-1 max-sm:text-xs', (hasStats || actions) && 'max-sm:hidden', hasStats && 'sm:hidden')}>{description}</p>}
          </div>
        </div>
        {actions && hasMore && (
          <Menu onOpenChange={(v) => v && setItems(headerMenuItems(actionsRef.current))}>
            <MenuTrigger
              aria-label={tc('moreActions')}
              title={tc('moreActions')}
              className="order-2 flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white ring-1 ring-inset ring-white/15 transition-colors hover:bg-white/15 data-[state=open]:bg-white/25 sm:hidden"
            >
              <Ellipsis className="size-5" aria-hidden />
            </MenuTrigger>
            <MenuContent className="max-w-[calc(100vw-2rem)] sm:hidden">
              {items.map((it, i) => (
                <MenuItem
                  key={i}
                  disabled={it.disabled}
                  checked={it.checked}
                  // Simge, gizli duran düğmenin kendi simgesidir (bizim çizdiğimiz SVG; kullanıcı verisi değil).
                  icon={it.icon && <span aria-hidden dangerouslySetInnerHTML={{ __html: it.icon }} />}
                  onSelect={() => it.el.click()}
                >
                  {it.label}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        )}
        {actions && (
          <div
            ref={actionsRef}
            className={cn(
              'items-center gap-2 max-sm:contents sm:flex sm:flex-wrap [&>*]:shrink-0',
              'max-sm:[&>*]:max-w-full max-sm:[&>.btn-primary]:order-1 max-sm:[&>[data-header-keep]]:order-1 max-sm:[&>.btn-primary]:h-9 max-sm:[&>.btn-primary]:gap-1.5 max-sm:[&>.btn-primary]:px-3 max-sm:[&>.btn-primary]:text-sm',
              'max-sm:[&>:not(.btn-primary):not([data-header-keep])]:hidden',
              '[&_.btn-ghost]:text-white [&_.btn-ghost:hover]:bg-white/10 [&_.btn-secondary]:border-white/15 [&_.btn-secondary]:bg-white/10 [&_.btn-secondary]:text-white [&_.btn-secondary:hover]:bg-white/15 [&_.bg-surface]:border-white/15 [&_.bg-surface]:bg-white/10 [&_.bg-surface]:text-white',
            )}
          >
            {actions}
          </div>
        )}
      </div>
      {reserve && <div aria-hidden data-testid="page-header-stats-pending" className="mt-2.5 -mb-3 h-[3.375rem] sm:mt-3 sm:-mb-4 xl:mb-0 xl:h-9" />}
      {hasStats && !reserve && <BandStats stats={stats!} />}
      {hasStats && !reserve && tabs && <BandTabsRow tabs={tabs} />}
    </section>
  );
}

/** Detay sayfası başlığının yanındaki marka renkli ikon kutusu. Kapsayan öğe `grid-cols-[auto_1fr]` olmalı. */
export function HeaderIcon({ children, tone = 'brand' }: { children: ReactNode; tone?: 'brand' | 'danger' }) {
  const color = tone === 'danger' ? 'bg-danger shadow-danger/30' : 'bg-brand shadow-brand/30';
  return (
    <span aria-hidden className={`row-span-3 flex size-12 shrink-0 items-center justify-center rounded-xl text-white shadow-sm [&>svg]:size-6 ${color}`}>
      {children}
    </span>
  );
}

/** Detay sayfasının başlığı altında en önemli 3-4 bilgiyi tek şeritte gösterir (durum, kişi, süre gibi). */
export function FactStrip({ items }: { items: { label: ReactNode; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-2 overflow-hidden rounded-xl border border-line bg-surface sm:grid-cols-4">
      {items.map((it, i) => (
        <div key={i} className="flex min-w-0 flex-col gap-1 border-line px-4 py-3 max-sm:nth-[n+3]:border-t max-sm:even:border-s sm:not-first:border-s">
          <dt className="text-xs font-medium uppercase tracking-wide text-muted">{it.label}</dt>
          <dd className="flex min-h-6 flex-wrap items-center gap-1.5 text-sm font-medium">{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Listede kaydın baş harfleri: satırları göz ucuyla ayırt etmeyi kolaylaştırır. */
export function InitialsTile({ name, className }: { name: string; className?: string }) {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toLocaleUpperCase('tr'))
    .join('');
  return (
    <span aria-hidden className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-sm font-semibold text-brand-strong ring-1 ring-brand/15', className)}>
      {letters}
    </span>
  );
}

const tileIcon: Record<Tone, string> = {
  neutral: 'bg-canvas text-muted ring-line',
  brand: 'bg-brand-soft text-brand ring-brand/15',
  success: 'bg-success-soft text-success ring-success/15',
  warning: 'bg-warning-soft text-warning ring-warning/15',
  danger: 'bg-danger-soft text-danger ring-danger/15',
};

const valueTone: Record<Tone, string> = {
  neutral: '',
  brand: 'text-brand',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
};

/**
 * Liste sayfalarının üstündeki özet kartı: renkli ikon, büyük sayı, kısa etiket.
 * `onClick` verilirse filtre düğmesi gibi çalışır; `pressed` seçili hali gösterir.
 */
export function StatTile({
  icon,
  label,
  value,
  tone = 'brand',
  alert,
  pressed,
  onClick,
  href,
  compact,
  children,
}: {
  icon: ReactNode;
  label: ReactNode;
  value: ReactNode;
  /** Telefonda üçlü dar ızgarada: ikon gizlenir, kart sütuna sığar (sayfa sağa taşmaz). */
  compact?: boolean;
  tone?: Tone;
  /** Sayı dikkat istiyorsa sayı tonun rengini alır; `danger` tonunda kart çerçevesi de kırmızılaşır. */
  alert?: boolean;
  pressed?: boolean;
  onClick?: () => void;
  /** Verilirse kart ilgili listeye giden bağlantı olur. */
  href?: string;
  children?: ReactNode;
}) {
  const body = (
    <>
      <span className="flex items-center gap-3.5">
        <span
          aria-hidden
          data-tile-icon
          className={cn(
            'flex size-11 max-sm:size-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset [&>svg]:size-5',
            tileIcon[tone],
            compact && 'max-sm:hidden',
          )}
        >
          {icon}
        </span>
        <span className="min-w-0">
          <span
            data-tile-value
            className={cn(
              'block text-2xl leading-tight font-semibold tabular-nums',
              alert && tone === 'danger' && 'text-danger',
            )}
          >
            {value}
          </span>
          <span data-tile-label className="block text-note leading-snug text-muted">{label}</span>
        </span>
      </span>
      {children}
    </>
  );
  const base = cn(
    'flex flex-col justify-start rounded-xl border bg-surface p-4 text-start shadow-sm transition-colors',
    compact && 'min-w-0 max-sm:p-3 [overflow-wrap:anywhere]',
    pressed
      ? 'border-brand ring-1 ring-brand'
      : alert && tone === 'danger'
        ? 'border-danger/40'
        : 'border-line',
  );
  if (href)
    return (
      <Link href={href} className={cn(base, 'hover:border-brand/40')}>
        {body}
      </Link>
    );
  return onClick ? (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(base, !pressed && 'hover:border-brand/40')}
    >
      {body}
    </button>
  ) : (
    <div className={base}>{body}</div>
  );
}

/**
 * Özet kartları dizisi. Masaüstünde ızgara (sütunları `className` ile verin, ör. `sm:grid-cols-3`); telefonda üst banttaki
 * şerit gibi yan yana, kaydırmasız küçük kartlar: sayı üstte, adı altta; hepsi tek ekranda (Cenk 26.12.2026).
 */
export function StatTileRow({ className, children }: { className?: string; children: ReactNode }) {
  const n = Children.toArray(children).length;
  return (
    <div
      data-testid="stat-tile-row"
      style={{ ['--tiles' as string]: n <= 4 ? n : 3 }}
      className={cn(
        'grid gap-2 max-sm:grid-cols-[repeat(var(--tiles),minmax(0,1fr))] sm:gap-3',
        'max-sm:[&>*]:items-center max-sm:[&>*]:px-1.5 max-sm:[&>*]:py-2 max-sm:[&>*]:text-center max-sm:[&_[data-tile-icon]]:hidden max-sm:[&_[data-tile-value]]:text-lg max-sm:[&_[data-tile-label]]:text-xs',
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Uzun formlarda bölüm: geniş ekranda solda başlık/açıklama, sağda alanlar. */
export function FormSection({
  icon,
  title,
  description,
  summary,
  children,
  id,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  /** Akordeonda bölüm kapalıyken başlığın altında görünen kısa özet (dolu alanlar). */
  summary?: ReactNode;
  children: ReactNode;
  /**
   * Bir AccordionGroup içinde katlanır bölüm anahtarı; kapalıyken alanlar yerinde kalır (form durumu kaybolmaz).
   * FormSteps içinde ise telefonda bu bölüm bir adım olur.
   */
  id?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const bodyId = useId();
  const fold = useAccordionSection(id, ref);
  const step = useStepSection(id, title, ref);
  const tc = useTranslations('common');
  const iconBox = icon && (
    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-5">
      {icon}
    </span>
  );
  if (step) {
    return (
      <section ref={ref} data-accordion-section={id} hidden={!step.visible} aria-labelledby={`${bodyId}-t`} className="px-5 pb-6 pt-5">
        {/* Adım çubuğu: geçilen adımlara dokunup geri dönülebilir, ileriye atlanamaz (alanlar denetlensin). */}
        <ol className="mb-5 flex gap-1.5" aria-label={tc('stepOf', { n: step.index + 1, total: step.total })}>
          {step.steps.map((s, i) => (
            <li key={s.id} className="flex-1">
              <button
                type="button"
                disabled={i >= step.currentIndex}
                onClick={() => step.go(s.id)}
                aria-current={i === step.currentIndex ? 'step' : undefined}
                aria-label={s.title}
                className={cn('block h-1.5 w-full rounded-full', i <= step.currentIndex ? 'bg-brand' : 'bg-line', i < step.currentIndex && 'cursor-pointer')}
              />
            </li>
          ))}
        </ol>
        <div className="mb-5 flex items-start gap-3">
          {iconBox}
          <div className="min-w-0">
            <p className="text-sm font-medium text-muted">{tc('stepOf', { n: step.index + 1, total: step.total })}</p>
            <h2 id={`${bodyId}-t`} className="text-lg font-semibold leading-snug">
              {title}
            </h2>
            {description && <p className="mt-1 text-sm leading-relaxed text-muted">{description}</p>}
          </div>
        </div>
        <div className="min-w-0">{children}</div>
      </section>
    );
  }
  if (fold) {
    return (
      <section ref={ref} data-accordion-section={id} data-open={fold.open || undefined} className="scroll-mt-20 border-b border-line last:border-b-0">
        <h2>
          <button
            type="button"
            aria-expanded={fold.open}
            aria-controls={bodyId}
            onClick={fold.toggle}
            className="flex min-h-14 w-full items-center gap-3 px-5 py-3 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand sm:px-6"
          >
            {iconBox}
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold">{title}</span>
              {description && fold.open && <span className="mt-0.5 block text-sm font-normal leading-relaxed text-muted">{description}</span>}
              {summary && !fold.open && <span className="mt-0.5 block truncate text-sm font-normal text-muted">{summary}</span>}
            </span>
            <ChevronDown aria-hidden className={cn('size-5 shrink-0 text-muted transition-transform', fold.open && 'rotate-180 text-brand')} />
          </button>
        </h2>
        <div id={bodyId} className={cn('min-w-0 px-5 pb-6 pt-2 sm:px-6', !fold.open && 'hidden')}>
          {children}
        </div>
      </section>
    );
  }
  return (
    <section ref={ref} data-accordion-section={id} className="grid gap-5 border-b border-line px-5 py-6 last:border-b-0 sm:px-6 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] lg:gap-10">
      <div className="flex items-start gap-3">
        {iconBox}
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{title}</h2>
          {description && <p className="mt-1 text-sm leading-relaxed text-muted">{description}</p>}
        </div>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** Formun altına yapışan kaydet çubuğu: uzun formda kaydet düğmesi hep görünür. */
export function FormActions({
  children,
  early,
  earlyFrom,
}: {
  children: ReactNode;
  /**
   * Adımlı formda (telefon) son adımdan önce de kaydedilebilsin diye gösterilen düğme: kalan adımlar isteğe bağlıysa
   * (ör. arıza açarken "bildiren ve teknisyen") kullanıcı İleri'ye basmadan kaydeder (denetim 24.12.2026, ekran-telefon-07).
   */
  early?: ReactNode;
  /** `early` düğmesinin göründüğü adımın (FormSection) id'si. */
  earlyFrom?: string;
}) {
  const steps = useFormSteps();
  const tc = useTranslations('common');
  // Telefonda adım adım formda alt menü çubuğu gizlenir: forma yer kalır (ekran-telefon-05).
  useHideTabBar(!!steps && steps.steps.length > 1);
  if (steps && steps.steps.length > 1) {
    const last = steps.index >= steps.steps.length - 1;
    const upNext = steps.steps[steps.index + 1];
    return (
      <div className="sticky bottom-(--tabbar-h) z-10 flex flex-wrap items-center gap-2 rounded-b-xl border-t border-line bg-surface px-4 py-3">
        {steps.error && (
          <p role="alert" className="basis-full text-sm font-medium text-danger">
            {steps.error}
          </p>
        )}
        {steps.index > 0 && (
          <button
            type="button"
            onClick={steps.back}
            aria-label={last ? tc('stepBack') : undefined}
            className={buttonClass({ variant: 'secondary', className: cn('shrink-0', last ? 'w-11 self-start px-0' : 'px-3') })}
          >
            <ArrowLeft className="size-4" aria-hidden />
            {!last && tc('stepBack')}
          </button>
        )}
        {last ? (
          // Son adım: formun kendi düğmeleri alt alta, asıl düğme üstte (Vazgeç bağlantısı burada gereksiz, gizlenir).
          <div className="flex min-w-0 flex-1 flex-col-reverse gap-2 [&>.btn-ghost]:hidden [&>a:not([class*=btn])]:hidden [&>button]:w-full">{children}</div>
        ) : (
          <>
          {early && steps.current === earlyFrom && <div className="shrink-0">{early}</div>}
          <button type="button" onClick={() => void steps.next()} className={buttonClass({ variant: early && steps.current === earlyFrom ? 'secondary' : 'primary', className: 'min-w-0 flex-1' })}>
            <span className="truncate">{upNext ? tc('nextTo', { title: upNext.title }) : tc('next')}</span>
            <ArrowRight className="size-4 shrink-0" aria-hidden />
          </button>
          </>
        )}
      </div>
    );
  }
  return (
    <div className="sticky bottom-(--tabbar-h) z-10 flex flex-wrap items-center justify-end gap-x-2 gap-y-1.5 rounded-b-xl border-t border-line bg-surface px-5 py-3 backdrop-blur sm:flex-nowrap sm:px-6 sm:py-3.5 max-sm:[&>p]:basis-full max-sm:[&>p]:text-end">
      {children}
    </div>
  );
}

/** Boş ekran görseli: asansör kapısı motifi üzerinde konu ikonu. Süs amaçlıdır, ekran okuyucudan gizlenir. */
function EmptyArt({ icon }: { icon: ReactNode }) {
  return (
    <div aria-hidden className="relative mb-5 h-28 w-36">
      <svg viewBox="0 0 144 112" className="absolute inset-0 size-full text-line" fill="none">
        <rect x="30" y="6" width="84" height="100" rx="10" className="fill-canvas" stroke="currentColor" strokeWidth="2" />
        <rect x="40" y="18" width="31" height="88" rx="3" className="fill-surface" stroke="currentColor" strokeWidth="2" />
        <rect x="73" y="18" width="31" height="88" rx="3" className="fill-surface" stroke="currentColor" strokeWidth="2" />
        <circle cx="122" cy="40" r="3" className="fill-brand/30" />
        <circle cx="122" cy="52" r="3" className="fill-brand/60" />
        <path d="M14 106h116" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span className="absolute start-1/2 top-1/2 flex size-14 -translate-x-1/2 -translate-y-1/3 items-center justify-center rounded-2xl bg-brand text-on-brand shadow-lg shadow-brand/30 ring-4 ring-surface [&>svg]:size-7">
        {icon}
      </span>
    </div>
  );
}

/**
 * Boş liste / "kayıt bulunamadı" kutusu. Ekrandaki bir sorgu sunucu hatası ya da bağlantı kopması yüzünden hiç veri
 * alamadıysa bu kutu kendiliğinden "Yüklenemedi – Tekrar dene" olur (denetim 24.12, web-kod-04): hata durumunu ayrıca
 * yazmayı unutan ekran da "kayıt yok" diye yanıltmaz. `ignoreErrors`: sorguyla ilgisi olmayan boş kutular için.
 */
export function EmptyState({ icon, title, description, action, ignoreErrors }: { icon?: ReactNode; title: ReactNode; description?: ReactNode; action?: ReactNode; ignoreErrors?: boolean }) {
  const failed = useFailedQueries();
  if (failed.failed && !ignoreErrors) return <LoadError error={failed.error} onRetry={failed.retry} />;
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      {icon && <EmptyArt icon={icon} />}
      <p className="text-base font-semibold">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** İşlem (⋯) ya da seçim kutusu sütununun başlığı: görünmez, ekran okuyucu için adı vardır (hiz-erisilebilirlik-14). */
export function ActionsTh({ className, select }: { className?: string; select?: boolean }) {
  const t = useTranslations('common');
  return (
    <th className={className}>
      <span className="sr-only">{t(select ? 'selectColumn' : 'tableActions')}</span>
    </th>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-line/70', className)} />;
}

export function Alert({ tone = 'danger', children }: { tone?: 'danger' | 'warning' | 'success' | 'brand'; children: ReactNode }) {
  const map = {
    danger: 'bg-danger-soft text-danger border-danger/20',
    warning: 'bg-warning-soft text-warning border-warning/25',
    success: 'bg-success-soft text-success border-success/20',
    brand: 'bg-brand-soft text-brand-strong border-brand/20',
  };
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('rounded-lg border px-3.5 py-2.5 text-sm', map[tone])}>
      {children}
    </div>
  );
}
