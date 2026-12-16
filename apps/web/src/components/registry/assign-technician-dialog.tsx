'use client';
import { UserPlus } from 'lucide-react';
import { TECHNICIAN_ROLES } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Select } from '@/components/ui/field';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import type { StaffRef } from '@/lib/types';

type Role = (typeof TECHNICIAN_ROLES)[number];
/** Atamayı kaldırmak bilinçli seçim olmalı; varsayılan boş seçimle kaydedilemez. */
const CLEAR = '__clear';

/** Seçilen asansörlere toplu bakım/arıza teknisyeni atar veya atamayı kaldırır. */
export function AssignTechnicianDialog({ ids, open, onOpenChange, onDone }: { ids: string[]; open: boolean; onOpenChange: (v: boolean) => void; onDone: () => void }) {
  const t = useTranslations('elevators.assign');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const [role, setRole] = useState<Role>('MAINTENANCE');
  const [userId, setUserId] = useState('');
  const [busy, setBusy] = useState(false);
  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<StaffRef[]>('/elevators/staff-options'), staleTime: 60_000, enabled: open });

  const save = async () => {
    setBusy(true);
    try {
      const r = await post<{ count: number }>('/elevators/assign-technician', { ids, role, userId: userId === CLEAR ? null : userId });
      toast.success(t('done', { count: r.count }));
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      icon={<UserPlus />}
      title={t('title')}
      description={t('description', { count: ids.length })}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={!userId} variant={userId === CLEAR ? 'danger' : undefined} onClick={save}>
            {userId === CLEAR ? t('submitClear') : t('submit')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('role')}>
          {(id) => (
            <Select id={id} value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {TECHNICIAN_ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`roles.${r}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('person')} hint={t('personHint')}>
          {(id, d) => (
            <Select id={id} aria-describedby={d} value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">{t('choose')}</option>
              {staff.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {fullName(s)}
                </option>
              ))}
              <option value={CLEAR}>{t('clear')}</option>
            </Select>
          )}
        </Field>
      </div>
    </Dialog>
  );
}
