import Link from 'next/link';
import { useEffect, useId, useRef, useState, type HTMLAttributes, type ReactNode, type RefObject } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/cn';
import { ChevronDown } from 'lucide-react';
import { useAccordionItem, useAccordionSection } from './accordion';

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
  const desc = acc && !acc.open && summary !== undefined && summary !== null && summary !== false ? summary : description;
  const headRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const fit = useCompactActions(headRef, titleRef, !!actions);
  // Cenk 22.12: düğmeler başlığın altına düşüp kartı uzatmasın. Başlık + açıklama esner (uzunsa alt satıra kırılır),
  // düğmeler hep başlık satırında sağda; telefonda küçülür, ikiden çoksa yalnız ikon kalır (globals.css `.card-actions`).
  return (
    <div ref={headRef} className={cn('flex items-center gap-3 border-b border-line px-5 py-3.5 sm:py-4', acc && 'relative cursor-pointer select-none', fit === 2 && 'flex-wrap')}>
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
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {icon && (
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-4">
            {icon}
          </span>
        )}
        <div ref={titleRef} className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold break-words">{title}</h2>
          {desc && <div className="mt-0.5 text-sm break-words text-muted max-sm:line-clamp-2">{desc}</div>}
        </div>
      </div>
      {actions && (
        <div data-compact={fit > 0 || undefined} className={cn('card-actions flex shrink-0 items-center gap-1.5 sm:gap-2', acc && 'relative z-10', fit === 2 && 'order-last basis-full flex-wrap', fit === 2 && icon && 'ps-11')}>
          {actions}
        </div>
      )}
      {acc && <AccordionChevron open={acc.open} />}
    </div>
  );
}

/**
 * Başlık yazısına 9 rem'den az yer kalıyorsa (telefonda uzun başlık + yazılı düğme) düğmeler yalnız ikona iner
 * (globals.css `.card-actions[data-compact]`). Kart genişliği değişince yeniden ölçülür.
 */
function useCompactActions(head: RefObject<HTMLElement | null>, title: RefObject<HTMLElement | null>, enabled: boolean) {
  // 0: düğmeler yazılı, 1: yalnız ikon, 2: hâlâ sığmıyor (ikonsuz düğmeler) → düğmeler başlığın altına iner.
  const [level, setLevel] = useState(0);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = head.current;
    if (!enabled || !el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [enabled, head]);
  useEffect(() => setLevel(0), [width]);
  useEffect(() => {
    if (!enabled || level >= 2 || !title.current || !width) return;
    if (title.current.clientWidth < (level === 0 ? 144 : 96)) setLevel(level + 1);
  });
  return level;
}

/** Akordeon başlığındaki ok: kapalıyken gri daire, açıkken marka renginde dolu daire ve yukarı döner. */
export function AccordionChevron({ open, className }: { open: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'acc-chevron pointer-events-none flex size-7 shrink-0 items-center justify-center rounded-full transition-[background-color,color,rotate] duration-200',
        open ? 'rotate-180 bg-brand text-on-brand' : 'bg-canvas text-muted ring-1 ring-line ring-inset',
        className,
      )}
    >
      <ChevronDown className="size-4" />
    </span>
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
  alert?: boolean;
  active?: boolean;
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

function BandStatChip({ s }: { s: BandStat }) {
  const hot = s.tone === 'danger' && s.alert;
  const cls = cn(
    'inline-flex h-11 shrink-0 items-center gap-2.5 rounded-xl px-3.5 text-start ring-1 ring-inset transition-colors',
    s.active ? 'bg-white text-ink ring-white' : hot ? 'bg-danger/25 text-white ring-danger/60 hover:bg-danger/35' : 'bg-white/[0.06] text-white ring-white/10',
    !s.active && (s.onClick || s.href) && !hot && 'hover:bg-white/12',
  );
  const body = (
    <>
      <span className="text-lg font-semibold tabular-nums leading-none">{s.value}</span>
      <span className={cn('flex items-center gap-1.5 text-[13px] leading-tight whitespace-nowrap', s.active ? 'text-muted' : 'text-white/70')}>
        {s.tone && <span aria-hidden className={cn('size-2 shrink-0 rounded-full', bandDot[s.tone], hot && 'animate-pulse')} />}
        {s.label}
      </span>
      {s.progress !== undefined && (
        <span aria-hidden className={cn('block h-1.5 w-12 overflow-hidden rounded-full', s.active ? 'bg-canvas' : 'bg-white/15')}>
          <span className="block h-full rounded-full bg-success" style={{ inlineSize: `${Math.max(0, Math.min(100, s.progress))}%` }} />
        </span>
      )}
    </>
  );
  if (s.href)
    return (
      <Link href={s.href} className={cls} aria-current={s.active ? 'true' : undefined}>
        {body}
      </Link>
    );
  if (s.onClick)
    return (
      <button type="button" onClick={s.onClick} aria-pressed={!!s.active} className={cls}>
        {body}
      </button>
    );
  return <span className={cls}>{body}</span>;
}

export function PageHeader({
  title,
  description,
  actions,
  icon,
  stats,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  icon?: ReactNode;
  /** Sayfaya özel özet sayılar; telefonda yana kayan tek satır olur. */
  stats?: BandStat[];
}) {
  const hasStats = !!stats?.length;
  return (
    <section className="relative mb-6 overflow-hidden rounded-2xl bg-night px-5 py-4 text-white ring-white/10 sm:px-7 sm:py-6 dark:ring-1 [.gap-6>&]:mb-0">
      <div aria-hidden className="pointer-events-none absolute -end-24 -top-32 size-80 rounded-full bg-brand/30 blur-3xl" />
      <div className="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          {icon && (
            <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand text-on-brand shadow-sm shadow-black/30 sm:size-12 [&>svg]:size-5 sm:[&>svg]:size-6">
              {icon}
            </span>
          )}
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight sm:text-[26px] sm:leading-tight">{title}</h1>
            {description && <p className={cn('mt-1 line-clamp-2 max-w-2xl text-sm text-white/60', hasStats && 'max-sm:hidden')}>{description}</p>}
          </div>
        </div>
        {actions && (
          <div className="flex items-center gap-2 max-sm:-mx-5 max-sm:w-[calc(100%+2.5rem)] max-sm:overflow-x-auto max-sm:px-5 max-sm:[scrollbar-width:none] sm:flex-wrap [&>*]:shrink-0 max-sm:[&>.btn-primary]:-order-1 [&_.btn-ghost]:text-white [&_.btn-ghost:hover]:bg-white/10 [&_.btn-secondary]:border-white/15 [&_.btn-secondary]:bg-white/10 [&_.btn-secondary]:text-white [&_.btn-secondary:hover]:bg-white/15 [&_.bg-surface]:border-white/15 [&_.bg-surface]:bg-white/10 [&_.bg-surface]:text-white">
            {actions}
          </div>
        )}
      </div>
      {hasStats && (
        <div className="relative -mx-5 mt-4 flex gap-2 overflow-x-auto px-5 [scrollbar-width:none] sm:mx-0 sm:mt-5 sm:flex-wrap sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden">
          {stats!.map((s) => (
            <BandStatChip key={s.key} s={s} />
          ))}
        </div>
      )}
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
          <dt className="text-[12px] font-medium uppercase tracking-wide text-muted">{it.label}</dt>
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
    <span aria-hidden className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-[13px] font-semibold text-brand-strong ring-1 ring-brand/15', className)}>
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
  children,
}: {
  icon: ReactNode;
  label: ReactNode;
  value: ReactNode;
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
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset [&>svg]:size-5',
            tileIcon[tone],
          )}
        >
          {icon}
        </span>
        <span className="min-w-0">
          <span
            className={cn(
              'block text-2xl leading-tight font-semibold tabular-nums',
              alert && tone === 'danger' && 'text-danger',
            )}
          >
            {value}
          </span>
          <span className="block text-[13px] leading-snug text-muted">{label}</span>
        </span>
      </span>
      {children}
    </>
  );
  const base = cn(
    'flex flex-col justify-start rounded-xl border bg-surface p-4 text-start shadow-xs transition-colors',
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
 * Kapalı form bölümünün başlığında doldurulmuş alanların kısa özeti ("Ceren Altunkaya · 0532 … · ceren@…").
 * Alanlar DOM'dan okunur; her form için ayrı kod gerekmez. `data-summary` taşıyan öğe (ör. rehberden seçilen kişi)
 * kendi metnini verir. Şifre, onay kutusu ve ilk seçenekte duran seçimler sayılmaz.
 */
function readFilled(root: HTMLElement): string {
  const parts: string[] = [];
  root.querySelectorAll<HTMLElement>('input, select, textarea, [data-summary]').forEach((f) => {
    let v = '';
    if (f.dataset.summary) v = f.dataset.summary;
    else if (f instanceof HTMLInputElement) {
      if (['hidden', 'password', 'checkbox', 'radio', 'file', 'button', 'submit', 'search'].includes(f.type)) return;
      v = f.value;
    } else if (f instanceof HTMLTextAreaElement) v = f.value;
    else if (f instanceof HTMLSelectElement) v = f.selectedIndex > 0 && f.value ? (f.selectedOptions[0]?.text ?? '') : '';
    v = v.trim().replace(/\s+/g, ' ');
    if (v) parts.push(v.length > 40 ? `${v.slice(0, 39)}…` : v);
  });
  return parts.slice(0, 4).join(' · ');
}

function useFilledSummary(ref: RefObject<HTMLElement | null>, active: boolean) {
  const [text, setText] = useState('');
  // Form yeniden çizildikçe (setValue/reset olay üretmez) ve yazıldıkça özet güncellenir.
  useEffect(() => {
    if (active && ref.current) {
      const next = readFilled(ref.current);
      if (next !== text) setText(next);
    }
  });
  useEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    const read = () => setText(readFilled(el));
    el.addEventListener('input', read);
    el.addEventListener('change', read);
    return () => {
      el.removeEventListener('input', read);
      el.removeEventListener('change', read);
    };
  }, [active, ref]);
  return text;
}

/** Uzun formlarda bölüm: geniş ekranda solda başlık/açıklama, sağda alanlar. */
export function FormSection({
  icon,
  title,
  description,
  children,
  id,
  summary,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  /** Bir AccordionGroup içinde katlanır bölüm anahtarı; kapalıyken alanlar yerinde kalır (form durumu kaybolmaz). */
  id?: string;
  /** Kapalıyken başlıkta gösterilecek özet; verilmezse doldurulan alanlardan kendiliğinden çıkarılır. */
  summary?: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodyId = useId();
  const t = useTranslations('common');
  const fold = useAccordionSection(id, ref);
  const filled = useFilledSummary(bodyRef, !!fold && !fold.open && summary === undefined);
  // Kapalı bölümde doğrulama hatası belirince bölüm kendiliğinden açılır (yalnız hata yeni çıktığında; kullanıcı
  // isterse yeniden kapatabilir).
  const hadError = useRef(false);
  useEffect(() => {
    const has = !!bodyRef.current?.querySelector('[aria-invalid="true"], [role="alert"][id$="-msg"]');
    if (has && !hadError.current && fold && !fold.open) fold.show();
    hadError.current = has;
  });
  const iconBox = icon && (
    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-[18px]">
      {icon}
    </span>
  );
  if (fold) {
    const closedText = summary ?? (filled || t('notFilled'));
    return (
      <section ref={ref} data-accordion-section={id} data-open={fold.open || undefined} className="acc-section form-section scroll-mt-20 border-b border-line last:border-b-0">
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
              <span className="block text-[15px] font-semibold">{title}</span>
              {fold.open
                ? description && <span className="mt-0.5 block text-[13px] font-normal leading-relaxed text-muted">{description}</span>
                : <span data-testid="section-summary" className={cn('mt-0.5 block truncate text-[13px] font-normal', filled || summary !== undefined ? 'text-ink/80' : 'text-muted')}>{closedText}</span>}
            </span>
            <AccordionChevron open={fold.open} />
          </button>
        </h2>
        <div ref={bodyRef} id={bodyId} className="acc-body min-w-0 px-5 pb-6 pt-2 sm:px-6">
          {children}
        </div>
      </section>
    );
  }
  return (
    <section ref={ref} data-accordion-section={id} className="form-section grid gap-5 border-b border-line px-5 py-6 last:border-b-0 sm:px-6 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] lg:gap-10">
      <div className="flex items-start gap-3">
        {iconBox}
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {description && <p className="mt-1 text-[13px] leading-relaxed text-muted">{description}</p>}
        </div>
      </div>
      <div ref={bodyRef} className="min-w-0">{children}</div>
    </section>
  );
}

/** Formun altına yapışan kaydet çubuğu: uzun formda kaydet düğmesi hep görünür. */
export function FormActions({ children }: { children: ReactNode }) {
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
      <span className="absolute start-1/2 top-1/2 flex size-14 -translate-x-1/2 -translate-y-1/3 items-center justify-center rounded-2xl bg-brand text-on-brand shadow-lg shadow-brand/30 ring-4 ring-surface rtl:translate-x-1/2 [&>svg]:size-7">
        {icon}
      </span>
    </div>
  );
}

export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: ReactNode; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      {icon && <EmptyArt icon={icon} />}
      <p className="text-[15px] font-semibold">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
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
