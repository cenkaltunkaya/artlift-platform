'use client';
import { ANNOUNCEMENT_LEVELS, CUSTOMER_ROLE_KEYS, type AnnouncementLevel, type AnnouncementTargetMode, type CustomerRoleKey } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, MapPin, Megaphone, MessageSquare, Search, Send, Smartphone, UserRound, Users, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useState } from 'react';
import { toast } from 'sonner';
import { AnnouncementCard } from '@/components/messages/announcement-card';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Card, CardHeader, PageHeader } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { LEVEL_CARD, LEVEL_TEXT, type AnnouncementPreview, type AnnouncementTargets } from '@/lib/announcements';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';

type Picked = { kind: 'customer' | 'building' | 'user'; id: string; label: string };

/**
 * Yeni duyuru (22.12.2026, Cenk): başlık, metin, önem seviyesi, hedef (hepsi / seçilenler / ilçe) ve müşteri rolü
 * süzgeci. Kanal: uygulama bildirimi ve portal bildirimi her zaman; SMS isteğe bağlı (ücretli, varsayılan kapalı).
 * Önizleme kaç kişiye gideceğini canlı gösterir; gönderim onay ister.
 */
export default function NewAnnouncementPage() {
  const t = useTranslations('announcements');
  const tf = useTranslations('announcements.form');
  const tc = useTranslations('common');
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [level, setLevel] = useState<AnnouncementLevel>('IMPORTANT');
  const [mode, setMode] = useState<AnnouncementTargetMode>('ALL');
  const [picked, setPicked] = useState<Picked[]>([]);
  const [districts, setDistricts] = useState<string[]>([]);
  const [roles, setRoles] = useState<CustomerRoleKey[]>([]);
  const [sms, setSms] = useState(false);
  const [search, setSearch] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const q = useDeferredValue(search.trim());

  const target = {
    mode,
    customerIds: mode === 'SELECTED' ? picked.filter((p) => p.kind === 'customer').map((p) => p.id) : [],
    buildingIds: mode === 'SELECTED' ? picked.filter((p) => p.kind === 'building').map((p) => p.id) : [],
    userIds: mode === 'SELECTED' ? picked.filter((p) => p.kind === 'user').map((p) => p.id) : [],
    districts: mode === 'DISTRICT' ? districts : [],
    roleKeys: roles,
  };
  const targetReady = mode === 'ALL' || (mode === 'SELECTED' ? picked.length > 0 : districts.length > 0);
  const preview = useQuery({
    queryKey: ['announcements', 'preview', target, sms, title, body],
    queryFn: () => post<AnnouncementPreview>('/announcements/preview', { target, sms, title, body }),
    enabled: targetReady,
    placeholderData: (prev) => prev,
  });
  const options = useQuery({ queryKey: ['announcements', 'targets', q], queryFn: () => api<AnnouncementTargets>(`/announcements/targets?q=${encodeURIComponent(q)}`), placeholderData: (prev) => prev });

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const add = (p: Picked) => setPicked((x) => (x.some((y) => y.id === p.id) ? x : [...x, p]));
  const count = preview.data?.recipients ?? 0;

  const validate = () => {
    const e: Record<string, string> = {};
    if (!title.trim()) e.title = 'errors.required';
    if (!body.trim()) e.body = 'errors.required';
    if (!targetReady) e.target = tf('targetRequired');
    setErrors(e);
    return !Object.keys(e).length;
  };
  const submit = async () => {
    setBusy(true);
    try {
      const r = await post<{ id: string; recipients: number; duplicate?: boolean }>('/announcements', { title, body, level, target, sms });
      if (r.duplicate) toast.info(t('duplicate'));
      else toast.success(t('sent', { count: r.recipients }));
      await qc.invalidateQueries({ queryKey: ['announcements'] });
      router.push(`/announcements/${r.id}`);
    } catch (e) {
      toast.error(errorText(e));
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 pb-24">
      <BackLink href="/announcements">{t('title')}</BackLink>
      <PageHeader icon={<Megaphone />} title={t('new')} description={tf('description')} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader icon={<MessageSquare />} title={tf('content')} />
            <div className="flex flex-col gap-4 p-5">
              <Field label={tf('title')} error={errors.title} hint={tf('titleHint')}>
                {(id, describedBy) => <Input id={id} aria-describedby={describedBy} aria-invalid={!!errors.title} value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder={tf('titlePlaceholder')} />}
              </Field>
              <Field label={tf('body')} error={errors.body}>
                {(id, describedBy) => <Textarea id={id} aria-describedby={describedBy} aria-invalid={!!errors.body} value={body} maxLength={1000} rows={5} onChange={(e) => setBody(e.target.value)} placeholder={tf('bodyPlaceholder')} />}
              </Field>
              <fieldset>
                <legend className="mb-2 text-sm font-medium">{tf('level')}</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                  {ANNOUNCEMENT_LEVELS.map((l) => (
                    <label key={l} className={cn('flex min-h-12 cursor-pointer items-start gap-2 rounded-lg border p-3', level === l ? LEVEL_CARD[l] : 'border-line')}>
                      <input type="radio" name="level" className="mt-1 accent-current" checked={level === l} onChange={() => setLevel(l)} />
                      <span className="min-w-0">
                        <span className={cn('block text-sm font-semibold', LEVEL_TEXT[l])}>{t(`level.${l}`)}</span>
                        <span className="block text-[0.8125rem] text-muted">{tf(`levelHint.${l}`)}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          </Card>

          <Card>
            <CardHeader icon={<Users />} title={tf('target')} description={tf('targetHint')} />
            <div className="flex flex-col gap-4 p-5">
              <div role="radiogroup" aria-label={tf('target')} className="grid grid-cols-3 gap-2">
                {(['ALL', 'SELECTED', 'DISTRICT'] as const).map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={cn('min-h-11 rounded-lg border px-2 text-sm font-medium', mode === m ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line')}>
                    {tf(`mode.${m}`)}
                  </button>
                ))}
              </div>
              {errors.target && <p className="text-sm text-danger">{errors.target}</p>}
              {mode === 'SELECTED' && (
                <div className="flex flex-col gap-3">
                  {picked.length > 0 && (
                    <ul className="flex flex-wrap gap-2" aria-label={tf('picked')}>
                      {picked.map((p) => (
                        <li key={p.id} className="inline-flex items-center gap-1 rounded-full bg-brand-soft py-1 ps-3 pe-1 text-sm text-brand-strong">
                          {p.label}
                          <button type="button" aria-label={tf('remove', { name: p.label })} onClick={() => setPicked((x) => x.filter((y) => y.id !== p.id))} className="rounded-full p-1 hover:bg-brand/10">
                            <X className="size-3.5" aria-hidden />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="relative">
                    <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                    <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tf('searchPlaceholder')} aria-label={tf('search')} className="ps-9" />
                  </div>
                  {q && options.data && (
                    <ul className="flex max-h-72 flex-col divide-y divide-line overflow-auto rounded-lg border border-line" data-testid="announcement-target-results">
                      {options.data.customers.map((c) => (
                        <TargetRow key={c.id} icon={<Building2 />} label={c.name} sub={tf('kind.customer')} onAdd={() => add({ kind: 'customer', id: c.id, label: c.name })} />
                      ))}
                      {options.data.buildings.map((b) => (
                        <TargetRow key={b.id} icon={<MapPin />} label={b.name} sub={[tf('kind.building'), b.customer, b.district].filter(Boolean).join(' · ')} onAdd={() => add({ kind: 'building', id: b.id, label: b.name })} />
                      ))}
                      {options.data.users.map((u) => (
                        <TargetRow key={u.id} icon={<UserRound />} label={u.name} sub={[tf('kind.user'), u.phone].join(' · ')} onAdd={() => add({ kind: 'user', id: u.id, label: u.name })} />
                      ))}
                      {!options.data.customers.length && !options.data.buildings.length && !options.data.users.length && <li className="px-3 py-3 text-sm text-muted">{tf('noMatch')}</li>}
                    </ul>
                  )}
                </div>
              )}
              {mode === 'DISTRICT' && (
                <fieldset className="grid gap-2 sm:grid-cols-2">
                  <legend className="sr-only">{tf('districts')}</legend>
                  {(options.data?.districts ?? []).map((d) => (
                    <label key={d.name} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-line px-3 has-checked:border-brand">
                      <Checkbox checked={districts.includes(d.name)} onChange={() => setDistricts((x) => toggle(x, d.name))} />
                      <span className="flex-1 text-sm font-medium">{d.name}</span>
                      <span className="text-[0.8125rem] text-muted">{tf('buildingCount', { count: d.buildings })}</span>
                    </label>
                  ))}
                  {options.data && !options.data.districts.length && <p className="text-sm text-muted">{tf('noDistricts')}</p>}
                </fieldset>
              )}
              <fieldset>
                <legend className="mb-2 text-sm font-medium">{tf('roles')}</legend>
                <div className="flex flex-wrap gap-2">
                  {CUSTOMER_ROLE_KEYS.map((r) => (
                    <label key={r} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-line px-3 has-checked:border-brand">
                      <Checkbox checked={roles.includes(r)} onChange={() => setRoles((x) => toggle(x, r))} />
                      <span className="text-sm">{t(`roles.${r}`)}</span>
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-[0.8125rem] text-muted">{tf('rolesHint')}</p>
              </fieldset>
            </div>
          </Card>

          <Card>
            <CardHeader icon={<Smartphone />} title={tf('channels')} />
            <div className="flex flex-col gap-2 p-5">
              <label className="flex min-h-12 items-center gap-3 rounded-lg border border-line px-4 py-2 opacity-90">
                <Checkbox checked disabled readOnly />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{tf('channel.APP')}</span>
                  <span className="block text-[0.8125rem] text-muted">{tf('channelHint.APP')}</span>
                </span>
              </label>
              <label className="flex min-h-12 items-center gap-3 rounded-lg border border-line px-4 py-2 opacity-90">
                <Checkbox checked disabled readOnly />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{tf('channel.WEB')}</span>
                  <span className="block text-[0.8125rem] text-muted">{tf('channelHint.WEB')}</span>
                </span>
              </label>
              <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-line px-4 py-2 has-checked:border-warning">
                <Checkbox checked={sms} onChange={() => setSms((x) => !x)} aria-label={tf('channel.SMS')} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{tf('channel.SMS')}</span>
                  <span className="block text-[0.8125rem] text-muted">{tf('channelHint.SMS')}</span>
                </span>
              </label>
            </div>
          </Card>
        </div>

        <div className="flex flex-col gap-4 lg:sticky lg:top-4 lg:self-start">
          <Card>
            <CardHeader icon={<Send />} title={tf('preview')} />
            <div className="flex flex-col gap-3 p-5" data-testid="announcement-preview">
              {!targetReady ? (
                <p className="text-sm text-muted">{tf('targetRequired')}</p>
              ) : preview.data ? (
                <>
                  <p className="text-2xl font-semibold tabular-nums">{tf('recipients', { count })}</p>
                  <ul className="flex flex-col gap-1 text-sm text-muted">
                    {CUSTOMER_ROLE_KEYS.filter((r) => preview.data.byRole[r]).map((r) => (
                      <li key={r}>
                        {t(`roles.${r}`)}: {preview.data.byRole[r]}
                      </li>
                    ))}
                    <li>{tf('appSummary', { users: preview.data.app.users, pushOn: preview.data.app.pushOn })}</li>
                    {sms && <li className="text-warning">{tf('smsSummary', { count: preview.data.sms.recipients, segments: preview.data.sms.segments })}</li>}
                  </ul>
                  {count === 0 && <Alert tone="warning">{tf('noRecipients')}</Alert>}
                </>
              ) : (
                <p className="text-sm text-muted">{tc('loading')}</p>
              )}
              <p className="text-[0.8125rem] font-medium text-muted">{tf('looksLike')}</p>
              <AnnouncementCard level={level} title={title || tf('titlePlaceholder')} body={body || tf('bodyPlaceholder')} />
            </div>
          </Card>
        </div>
      </div>

      <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface px-4 py-3 ps-[calc(var(--side-w)+1rem)]">
        <div className="flex items-center justify-end gap-2">
          <p className="me-auto text-sm text-muted">{targetReady && preview.data ? tf('recipients', { count }) : ''}</p>
          <Button onClick={() => validate() && setConfirm(true)} disabled={targetReady && preview.data?.recipients === 0}>
            <Send className="size-4" aria-hidden />
            {tf('send')}
          </Button>
        </div>
      </div>

      <Dialog
        open={confirm}
        onOpenChange={(o) => !busy && setConfirm(o)}
        title={tf('confirmTitle', { count })}
        description={sms ? tf('confirmSms', { count: preview.data?.sms.recipients ?? 0, segments: preview.data?.sms.segments ?? 0 }) : tf('confirmText')}
        tone={level === 'CRITICAL' ? 'danger' : 'brand'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(false)} disabled={busy}>
              {tc('cancel')}
            </Button>
            <Button loading={busy} onClick={() => void submit()}>
              {tf('sendNow')}
            </Button>
          </>
        }
      >
        <AnnouncementCard level={level} title={title} body={body} />
      </Dialog>
    </div>
  );
}

function TargetRow({ icon, label, sub, onAdd }: { icon: React.ReactNode; label: string; sub: string; onAdd: () => void }) {
  const tf = useTranslations('announcements.form');
  return (
    <li>
      <button type="button" onClick={onAdd} className="flex w-full items-center gap-3 px-3 py-2.5 text-start hover:bg-canvas">
        <span aria-hidden className="text-muted [&>svg]:size-4">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{label}</span>
          <span className="block truncate text-[0.8125rem] text-muted">{sub}</span>
        </span>
        <span className="text-sm font-medium text-brand">{tf('add')}</span>
      </button>
    </li>
  );
}
