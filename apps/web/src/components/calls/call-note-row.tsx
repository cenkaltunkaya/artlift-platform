'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Archive, Check, Ellipsis, ListTodo, PhoneIncoming, PhoneOutgoing } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button, buttonClass } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/field';
import { Badge } from '@/components/ui/misc';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { useConfirm } from '@/components/confirm';
import { TaskDialog } from '@/components/tasks/task-dialog';
import { post } from '@/lib/api';
import { callWho, type CallNote } from '@/lib/calls';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { displayPhone, useDate } from '@/lib/format';
import { useCan } from '@/lib/session';

/**
 * Görüşme notu satırı: yön simgesi, kim, konu, not, kim yazdı. Geri dönülecek ve açık notta "Geri dönüldü" düğmesi;
 * telefon varsa tek dokunuşla arama. `hideCustomer`: cari kartında cari adı tekrar yazılmaz.
 */
export function CallNoteRow({ n, hideCustomer }: { n: CallNote; hideCustomer?: boolean }) {
  const t = useTranslations('calls');
  const d = useDate();
  const can = useCan();
  const [done, setDone] = useState(false);
  // Ar-Ge tur 11: "Görev yap" — geri dönüşü bir kişiye ve saate verir (görev bu görüşmeye bağlanır).
  const [tasking, setTasking] = useState(false);
  const tt = useTranslations('tasks');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const archive = () =>
    confirm({
      title: t('archiveTitle'),
      description: t('archiveText'),
      confirmLabel: t('archive'),
      danger: true,
      run: async () => {
        try {
          await post(`/calls/${n.id}/archive`);
          void qc.invalidateQueries({ queryKey: ['calls'] });
          toast.success(t('archived'));
        } catch (e) {
          toast.error(errorText(e));
        }
      },
    });
  const open = n.callback && !n.callbackDoneAt;
  const phone = n.callerPhone ?? n.contact?.phone ?? null;
  const person = n.contact?.name ?? n.callerName;
  const place = n.building ?? (hideCustomer ? null : n.customer);
  const Icon = n.direction === 'OUT' ? PhoneOutgoing : PhoneIncoming;

  return (
    <li className="flex flex-wrap gap-x-3 gap-y-2 px-4 py-3" data-testid="call-row">
      <span
        role="img"
        aria-label={t(`direction.${n.direction}`)}
        title={t(`direction.${n.direction}`)}
        className={cn('mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg [&>svg]:size-4', open ? 'bg-warning-soft text-warning' : 'bg-canvas text-muted')}
      >
        <Icon />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {person &&
            (n.contact ? (
              <Link href={`/contacts/${n.contact.id}`} className="font-medium hover:text-brand">
                {person}
              </Link>
            ) : (
              <span className="font-medium">{person}</span>
            ))}
          {place && (
            <Link href={n.building ? `/buildings/${n.building.id}` : `/customers/${place.id}`} className={cn('truncate hover:text-brand', person ? 'text-sm text-muted' : 'font-medium')}>
              {place.name}
            </Link>
          )}
          {!person && !place && phone && (
            <span className="font-medium" dir="ltr">
              {displayPhone(phone)}
            </span>
          )}
          <Badge>{t(`topic.${n.topic}`)}</Badge>
          {open && <Badge tone="warning">{t('callbackOpen')}</Badge>}
        </div>
        <p className="mt-1 text-sm whitespace-pre-line text-ink">{n.note}</p>
        <p className="mt-1 text-xs text-muted">
          {[d.dateTime(n.createdAt), n.createdByName].filter(Boolean).join(' · ')}
        </p>
        {n.callbackDoneAt && (
          <p className="mt-1.5 flex items-start gap-1.5 text-xs text-success">
            <Check className="mt-px size-3.5 shrink-0" aria-hidden />
            <span>
              {t('doneBy', { name: n.callbackDoneByName ?? '', when: d.dateTime(n.callbackDoneAt) })}
              {n.callbackResult && <span className="text-ink"> · {n.callbackResult}</span>}
            </span>
          </p>
        )}
      </div>
      {(open || phone || can('call.manage')) && (
        <div className={cn('flex shrink-0 items-start gap-2', (open || phone) && 'max-sm:w-full max-sm:ps-12')}>
          {phone && (
            <a href={`tel:${phone}`} className={buttonClass({ variant: 'secondary', size: 'sm' })} aria-label={t('callBack', { name: person ?? displayPhone(phone) })}>
              {t('call')}
            </a>
          )}
          {open && can('call.manage') && (
            <Button size="sm" onClick={() => setDone(true)}>
              <Check className="size-4" aria-hidden />
              {t('markDone')}
            </Button>
          )}
          {can('call.manage') && (
            <Menu>
              <MenuTrigger asChild>
                <Button size="sm" variant="ghost" className="w-8 px-0! max-sm:ms-auto" aria-label={t('actions')}>
                  <Ellipsis className="size-4" aria-hidden />
                </Button>
              </MenuTrigger>
              <MenuContent>
                {open && can('task.manage') && (
                  <MenuItem icon={<ListTodo />} onSelect={() => setTasking(true)}>
                    {tt('fromCall')}
                  </MenuItem>
                )}
                <MenuItem danger icon={<Archive />} onSelect={archive}>
                  {t('archive')}
                </MenuItem>
              </MenuContent>
            </Menu>
          )}
        </div>
      )}
      {done && <DoneDialog id={n.id} onClose={() => setDone(false)} />}
      {tasking && (
        <TaskDialog
          open
          onOpenChange={setTasking}
          refTo={{ type: 'CALL', id: n.id, label: callWho(n) || (phone ? displayPhone(phone) : null) }}
          defaultTitle={tt('fromCallTitle', { who: callWho(n) || (phone ? displayPhone(phone) : '') })}
        />
      )}
      {dialog}
    </li>
  );
}

function DoneDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('calls');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [result, setResult] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await post(`/calls/${id}/done`, { result: result.trim() || null });
      void qc.invalidateQueries({ queryKey: ['calls'] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      toast.success(t('doneSaved'));
      onClose();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      icon={<Check />}
      title={t('markDone')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save}>
            {t('markDone')}
          </Button>
        </>
      }
    >
      <Field label={t('field.result')}>
        {(fid, dd) => <Textarea id={fid} aria-describedby={dd} rows={2} value={result} onChange={(e) => setResult(e.target.value)} placeholder={t('field.resultPlaceholder')} autoFocus />}
      </Field>
    </Dialog>
  );
}
