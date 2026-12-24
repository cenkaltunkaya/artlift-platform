'use client';
import { EDITABLE_MESSAGE_KINDS, fillTemplate, LOCALES, smsLength, TEMPLATE_SAMPLE, templateVars, validateTemplate, type MessageKind, type TemplateIssue } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Eye, FileText, Lock, RotateCcw, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { SwitchRow } from '@/components/ui/switch';
import { Alert, Badge, Card, CardHeader, EmptyState, FormActions, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, ApiError, post, put } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import type { SendResult, TemplateItem } from '@/lib/messages';
import { useCan } from '@/lib/session';

type Channel = 'SMS' | 'EMAIL';

/** Seçim düğmeleri (kanal, dil): telefonda büyük dokunma alanı. */
function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-lg bg-canvas p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn('h-9 flex-1 rounded-md px-3 text-sm font-medium', value === o.value ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function IssueList({ issues }: { issues: TemplateIssue[] }) {
  const t = useTranslations('messages');
  const tv = useTranslations('messages.vars');
  if (!issues.length) return null;
  return (
    <Alert tone="danger">
      <ul className="flex flex-col gap-1">
        {issues.map((i, n) => (
          <li key={n}>{t(`templateIssue.${i.code}`, { variable: 'variable' in i ? `{${i.variable}} (${tv.has(i.variable) ? tv(i.variable) : i.variable})` : '' })}</li>
        ))}
      </ul>
    </Alert>
  );
}

function Editor({ item, onSaved }: { item: TemplateItem; onSaved: (x: TemplateItem) => void }) {
  const t = useTranslations('messages.templates');
  const tv = useTranslations('messages.vars');
  const ts = useTranslations('messages');
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [subject, setSubject] = useState(item.subject ?? '');
  const [body, setBody] = useState(item.body);
  const [serverIssues, setServerIssues] = useState<TemplateIssue[]>([]);
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);
  const channel = item.channel;
  const dirty = body !== item.body || (channel === 'EMAIL' && subject !== (item.subject ?? ''));
  // Doğrulama ve SMS sayacı sunucudakiyle aynı ortak fonksiyonlardan (Türkçe harfler düz harfe çevrilir).
  const issues = body.trim() ? validateTemplate(item.kind, channel, { subject, body }) : [];
  const shown = issues.length ? issues : serverIssues;
  const present = new Set([...templateVars(body), ...(channel === 'EMAIL' ? templateVars(subject) : [])]);
  const sms = channel === 'SMS' ? smsLength(fillTemplate(body, TEMPLATE_SAMPLE)) : null;

  const insert = (v: string) => {
    const el = ref.current;
    const token = `{${v}}`;
    if (!el) return setBody(body + token);
    const s = el.selectionStart ?? body.length;
    const e = el.selectionEnd ?? body.length;
    const next = body.slice(0, s) + token + body.slice(e);
    setBody(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s + token.length, s + token.length);
    });
  };

  const path = `/message-templates/${item.kind}/${channel}/${item.locale}`;
  const payload = { subject: channel === 'EMAIL' ? subject : null, body };
  const save = async () => {
    setBusy('save');
    setServerIssues([]);
    try {
      onSaved(await put<TemplateItem>(path, payload));
      toast.success(t('saved'));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'TEMPLATE_INVALID') setServerIssues((e.body.meta?.issues as TemplateIssue[]) ?? []);
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const test = async () => {
    setBusy('test');
    try {
      const r = await post<SendResult>(`${path}/test`, payload);
      if (r.status === 'SKIPPED') toast.warning(t('testSkipped', { reason: ts.has(`skip.${r.skipReason}`) ? ts(`skip.${r.skipReason}`) : (r.skipReason ?? '') }));
      else toast.success(t('testSent', { to: r.to }));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const reset = () =>
    confirm({
      title: t('resetTitle'),
      description: t('resetText'),
      confirmLabel: t('reset'),
      run: async () => {
        try {
          const x = await post<TemplateItem>(`${path}/reset`);
          onSaved(x);
          setBody(x.body);
          setSubject(x.subject ?? '');
          toast.success(t('resetDone'));
        } catch (e) {
          toast.error(errorText(e));
        }
      },
    });

  return (
    <Card>
      <CardHeader
        icon={<FileText />}
        title={ts(`kind.${item.kind}`)}
        description={item.isDefault ? t('usingDefault') : t('customized')}
        actions={item.isDefault ? <Badge>{t('default')}</Badge> : <Badge tone="brand">{t('changed')}</Badge>}
      />
      <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          {channel === 'EMAIL' && (
            <Field label={t('subject')}>
              {(id) => <Input id={id} value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />}
            </Field>
          )}
          <Field label={channel === 'SMS' ? t('smsBody') : t('emailBody')} hint={t('bodyHint')}>
            {(id, d) => (
              <Textarea
                ref={ref}
                id={id}
                aria-describedby={d}
                aria-invalid={shown.length > 0}
                rows={channel === 'SMS' ? 5 : 10}
                maxLength={4000}
                value={body}
                onChange={(e) => {
                  setBody(e.target.value);
                  setServerIssues([]);
                }}
              />
            )}
          </Field>
          <div>
            <p className="mb-2 text-sm font-medium">{t('variables')}</p>
            <div className="flex flex-wrap gap-2">
              {item.variables.map((v) => {
                const req = item.requiredVariables.includes(v);
                return (
                  <button
                    key={v}
                    type="button"
                    onClick={() => insert(v)}
                    aria-label={t('insert', { name: tv.has(v) ? tv(v) : v })}
                    className={cn(
                      'inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-[0.8125rem] font-medium transition-colors',
                      present.has(v) ? 'border-brand/30 bg-brand-soft text-brand-strong' : 'border-line bg-surface text-ink hover:border-brand/40',
                    )}
                  >
                    {req && <Lock className="size-3.5" aria-hidden />}
                    {tv.has(v) ? tv(v) : v}
                    <code dir="ltr" className="text-xs text-muted">{`{${v}}`}</code>
                  </button>
                );
              })}
            </div>
            {item.requiredVariables.length > 0 && (
              <p className="mt-2 flex items-center gap-1.5 text-[0.8125rem] text-muted">
                <Lock className="size-3.5" aria-hidden />
                {t('requiredHint')}
              </p>
            )}
          </div>
          <IssueList issues={shown} />
        </div>

        <div className="flex flex-col gap-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Eye className="size-4 text-muted" aria-hidden />
            {t('preview')}
          </p>
          <div className="rounded-xl border border-line bg-canvas p-4" aria-live="polite">
            {channel === 'EMAIL' && subject && <p className="mb-2 font-medium">{fillTemplate(subject, TEMPLATE_SAMPLE)}</p>}
            <p className="text-sm break-words whitespace-pre-wrap">{sms ? sms.text : fillTemplate(body, TEMPLATE_SAMPLE)}</p>
          </div>
          {sms && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={sms.segments > 1 ? 'warning' : 'success'}>{ts('segments', { count: sms.segments })}</Badge>
              <span className="text-muted">{t('chars', { chars: sms.chars, limit: sms.singleLimit })}</span>
            </div>
          )}
          {sms && sms.segments > 1 && <Alert tone="warning">{t('multiSms', { count: sms.segments })}</Alert>}
          {sms && sms.encoding === 'UNICODE' && <Alert tone="warning">{t('unicode')}</Alert>}
          <p className="text-[0.8125rem] text-muted">{channel === 'SMS' ? t('previewHintSms') : t('previewHint')}</p>
        </div>
      </div>
      <FormActions>
        {!item.isDefault && (
          <Button variant="ghost" onClick={reset} className="me-auto" aria-label={t('reset')}>
            <RotateCcw className="size-4" aria-hidden />
            <span className="max-sm:hidden">{t('reset')}</span>
          </Button>
        )}
        <Button variant="secondary" loading={busy === 'test'} disabled={issues.length > 0 || !body.trim()} onClick={() => void test()}>
          <Send className="size-4" aria-hidden />
          <span className="sm:hidden">{t('testShort')}</span>
          <span className="max-sm:hidden">{t('test')}</span>
        </Button>
        <Button loading={busy === 'save'} disabled={!dirty || issues.length > 0 || !body.trim()} onClick={() => void save()}>
          <Check className="size-4" aria-hidden />
          {t('save')}
        </Button>
      </FormActions>
      {dialog}
    </Card>
  );
}

/** Firma ayarları > Mesaj metinleri: müşteriye giden SMS/e-posta metinleri (tür × kanal × dil). */
export default function MessageTemplatesPage() {
  const t = useTranslations('messages.templates');
  const ts = useTranslations('messages');
  const tl = useTranslations('locale');
  const can = useCan();
  const qc = useQueryClient();
  const allowed = can('message.settings');
  const list = useQuery({ queryKey: ['message-templates'], queryFn: () => api<TemplateItem[]>('/message-templates'), enabled: allowed });
  const [kind, setKind] = useState<MessageKind>(EDITABLE_MESSAGE_KINDS[0]!);
  const [channel, setChannel] = useState<Channel>('SMS');
  const [locale, setLocale] = useState<string>(LOCALES[0]);
  const [toggling, setToggling] = useState(false);
  const errorText = useErrorText();

  if (!allowed)
    return (
      <EmptyState icon={<Lock />} title={ts('templates.noAccessTitle')} description={ts('templates.noAccessText')} />
    );

  const items = list.data ?? [];
  const channels = [...new Set(items.filter((x) => x.kind === kind).map((x) => x.channel))];
  const ch = channels.includes(channel) ? channel : (channels[0] ?? 'SMS');
  const item = items.find((x) => x.kind === kind && x.channel === ch && x.locale === locale);
  const changed = (k: MessageKind) => items.some((x) => x.kind === k && !x.isDefault);
  const off = (k: MessageKind) => items.some((x) => x.kind === k && x.optional && !x.enabled);
  // Kapatılabilir mesaj (ör. ofisin açtığı arızada "arızanız alındı" SMS'i): tür bazında aç/kapat.
  const setEnabled = async (enabled: boolean) => {
    setToggling(true);
    try {
      await put<{ kind: MessageKind; enabled: boolean }>(`/message-templates/${kind}/enabled`, { enabled });
      qc.setQueryData<TemplateItem[]>(['message-templates'], (old) => old?.map((o) => (o.kind === kind ? { ...o, enabled } : o)));
      toast.success(enabled ? t('enabledOn') : t('enabledOff'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setToggling(false);
    }
  };

  return (
    <div className="flex flex-col gap-5 pb-4">
      <div>
        <BackLink href="/settings#messaging">{t('back')}</BackLink>
        <PageHeader icon={<FileText />} title={t('title')} description={t('description')} />
      </div>
      <Card className="grid gap-4 p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <Field label={t('kind')}>
          {(id) => (
            <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as MessageKind)}>
              {EDITABLE_MESSAGE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {ts(`kind.${k}`)}
                  {changed(k) ? ` · ${t('changed')}` : ''}
                  {off(k) ? ` · ${t('disabledBadge')}` : ''}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t('channel')}</span>
          <Segmented label={t('channel')} value={ch} options={channels.map((c) => ({ value: c, label: ts(`channel.${c}`) }))} onChange={setChannel} />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t('locale')}</span>
          <Segmented label={t('locale')} value={locale} options={LOCALES.map((l) => ({ value: l, label: tl(l) }))} onChange={setLocale} />
        </div>
      </Card>
      {item?.optional && (
        <SwitchRow label={t('enabled')} description={t('enabledHint')} checked={item.enabled} busy={toggling} onChange={(v) => void setEnabled(v)} />
      )}
      {list.isLoading ? (
        <Skeleton className="h-96" />
      ) : item ? (
        <Editor
          key={`${item.kind}|${item.channel}|${item.locale}|${item.version}|${item.isDefault}`}
          item={item}
          onSaved={(x) => qc.setQueryData<TemplateItem[]>(['message-templates'], (old) => old?.map((o) => (o.kind === x.kind && o.channel === x.channel && o.locale === x.locale ? x : o)))}
        />
      ) : null}
    </div>
  );
}
