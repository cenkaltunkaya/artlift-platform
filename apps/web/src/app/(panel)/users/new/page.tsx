'use client';
import { UserPlus } from 'lucide-react';
import { BackLink } from '@/components/registry/back-link';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CopySecret } from '@/components/copy-secret';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Card, PageHeader } from '@/components/ui/misc';
import { UserForm } from '@/components/users/user-form';
import { post } from '@/lib/api';
import { useCan } from '@/lib/session';
import { userHref } from '@/lib/staff';
import type { User } from '@/lib/types';

export default function NewUserPage() {
  const t = useTranslations('users');
  const router = useRouter();
  const qc = useQueryClient();
  const can = useCan();
  const [created, setCreated] = useState<{ user: User; tempPassword: string } | null>(null);

  return (
    <div>
      <BackLink href={can('staff.read') ? '/staff' : '/users'}>{t('title')}</BackLink>
      <PageHeader icon={<UserPlus />} title={t('new')} description={t('newDescription')} />
      <Card>
        <UserForm
          isNew
          cancelHref="/users"
          submitLabel={t('create')}
          defaultValues={{ firstName: '', lastName: '', phone: '', email: '', locale: 'tr', roleAssignments: [] }}
          onSubmit={async (v) => {
            const res = await post<{ user: User; tempPassword: string }>('/users', { ...v, permissionOverrides: [] });
            await qc.invalidateQueries({ queryKey: ['users'] });
            setCreated(res);
          }}
        />
      </Card>
      <Dialog
        open={!!created}
        onOpenChange={(o) => !o && created && router.replace(userHref(created.user, can('staff.read')))}
        title={t('createdTitle')}
        description={t('createdText')}
        footer={
          <>
            {/* urun-30: kişi açılınca personel kartı (işe giriş, izin, belgeler) aynı akışta doldurulur. */}
            {created && can('staff.manage') && created.user.roleAssignments?.some((a) => a.role.side === 'COMPANY') && (
              <Button variant="secondary" data-testid="user-created-staff-card" onClick={() => router.replace(`/staff/${created.user.id}`)}>
                {t('fillStaffCard')}
              </Button>
            )}
            <Button onClick={() => created && router.replace(userHref(created.user, can('staff.read')))}>{t('done')}</Button>
          </>
        }
      >
        {created && <CopySecret value={created.tempPassword} />}
      </Dialog>
    </div>
  );
}
