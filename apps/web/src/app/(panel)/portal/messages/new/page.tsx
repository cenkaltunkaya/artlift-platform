'use client';
import { CONVERSATION_RECIPIENTS, type ConversationRecipient } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Briefcase, Building2, MessageCircle, Send, Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Card, PageHeader, Skeleton } from '@/components/ui/misc';
import { LoadError } from '@/components/ui/load-error';
import { Avatar } from '@/components/ui/avatar';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { ConversationOptions, CustomerConversation } from '@/lib/conversations';
import { useErrorText } from '@/lib/errors';

const ICON: Record<ConversationRecipient, typeof Briefcase> = { MANAGEMENT: Briefcase, OFFICE: Building2, TECHNICIAN: Wrench };

/**
 * Müşteri: yeni mesaj (22.12.2026, Cenk). Kime: Yönetim / İdari işler-muhasebe / Teknik (binasına bakan usta).
 * Birden çok binası olan kişi binayı seçer; usta listesi seçilen binaya göre gelir. Dosya eki bu turda yok.
 */
export default function NewPortalMessagePage() {
  const t = useTranslations('portalMessages.new');
  const tm = useTranslations('portalMessages');
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const opt = useQuery({ queryKey: ['portal', 'conversations', 'options'], queryFn: () => api<ConversationOptions>('/portal/conversations/options') });
  const [recipient, setRecipient] = useState<ConversationRecipient | null>(null);
  const [buildingId, setBuildingId] = useState('');
  const [technicianId, setTechnicianId] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const buildings = opt.data?.buildings ?? [];
  const building = buildings.length === 1 ? buildings[0]! : buildings.find((b) => b.id === buildingId);
  const techs = building?.technicians ?? [];
  const tech = techs.length === 1 ? techs[0]!.id : technicianId;
  const missing = {
    recipient: !recipient,
    building: buildings.length > 1 && !buildingId,
    technician: recipient === 'TECHNICIAN' && !tech,
    subject: !subject.trim(),
    body: !body.trim(),
  };
  const submit = async () => {
    setTried(true);
    if (Object.values(missing).some(Boolean)) return;
    setBusy(true);
    try {
      const c = await post<CustomerConversation>('/portal/conversations', {
        recipient,
        subject: subject.trim(),
        body: body.trim(),
        ...(building ? { buildingId: building.id } : {}),
        ...(recipient === 'TECHNICIAN' ? { technicianId: tech } : {}),
      });
      toast.success(t('sent'));
      void qc.invalidateQueries({ queryKey: ['portal'] });
      router.push(`/portal/messages/${c.id}`);
    } catch (e) {
      toast.error(errorText(e));
      setBusy(false);
    }
  };
  return (
    // ekran-portal-13: bilgisayarda yazı kutusu ekranı boydan boya kaplamasın.
    <div className="flex w-full max-w-3xl flex-col gap-4">
      <BackLink href="/portal/messages">{tm('title')}</BackLink>
      <PageHeader icon={<MessageCircle />} title={t('title')} description={t('description')} />
      {opt.isLoading ? (
        <Skeleton className="h-60" />
      ) : opt.isError ? (
        <LoadError error={opt.error} retrying={opt.isFetching} onRetry={() => opt.refetch()} />
      ) : (
        <Card className="flex flex-col gap-5 p-4 sm:p-5">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium text-ink">{t('to')}</legend>
            <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t('to')}>
              {CONVERSATION_RECIPIENTS.map((r) => {
                const Icon = ICON[r];
                const on = recipient === r;
                return (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setRecipient(r)}
                    data-testid={`recipient-${r}`}
                    className={cn('flex items-start gap-3 rounded-xl border p-3 text-start transition-colors', on ? 'border-brand bg-brand-soft ring-2 ring-brand/30' : 'border-line bg-surface hover:bg-canvas')}
                  >
                    <span aria-hidden className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg', on ? 'bg-brand text-on-brand' : 'bg-canvas text-muted')}>
                      <Icon className="size-5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block font-medium">{tm(`to.${r}`)}</span>
                      <span className="block text-[0.8125rem] text-muted">{t(`hint.${r}`)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {tried && missing.recipient && <p className="text-[0.8125rem] text-danger">{t('pickRecipient')}</p>}
          </fieldset>
          {buildings.length > 1 && (
            <Field label={t('building')} error={tried && missing.building ? 'errors.required' : undefined}>
              {(id, describedBy) => (
                <Select id={id} aria-describedby={describedBy} value={buildingId} onChange={(e) => (setBuildingId(e.target.value), setTechnicianId(''))} data-testid="message-building">
                  <option value="">{t('pickBuilding')}</option>
                  {buildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          {recipient === 'TECHNICIAN' &&
            (building && !techs.length ? (
              <Alert tone="warning">{t('noTechnician')}</Alert>
            ) : building && techs.length > 1 ? (
              <Field label={t('technician')} error={tried && missing.technician ? 'errors.required' : undefined}>
                {(id, describedBy) => (
                  <Select id={id} aria-describedby={describedBy} value={technicianId} onChange={(e) => setTechnicianId(e.target.value)}>
                    <option value="">{t('pickTechnician')}</option>
                    {techs.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : building && techs.length === 1 ? (
              <p className="flex items-center gap-2 text-sm text-muted" data-testid="message-technician">
                <Avatar user={techs[0]!} size="md" />
                {t('technicianOne', { name: techs[0]!.name })}
              </p>
            ) : null)}
          <Field label={t('subject')} error={tried && missing.subject ? 'errors.required' : undefined}>
            {(id, describedBy) => <Input id={id} aria-describedby={describedBy} maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={t('subjectPlaceholder')} data-testid="message-subject" />}
          </Field>
          <Field label={t('body')} error={tried && missing.body ? 'errors.required' : undefined} hint={t('bodyHint')}>
            {(id, describedBy) => <Textarea id={id} aria-describedby={describedBy} rows={5} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} data-testid="message-body" />}
          </Field>
          <div className="flex justify-end">
            <Button onClick={() => void submit()} loading={busy} disabled={recipient === 'TECHNICIAN' && !!building && !techs.length} data-testid="message-send">
              <Send className="size-4 rtl:rotate-180" aria-hidden />
              {t('send')}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
