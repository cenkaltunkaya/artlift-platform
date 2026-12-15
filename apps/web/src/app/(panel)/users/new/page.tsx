'use client';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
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
import type { User } from '@/lib/types';

export default function NewUserPage() {
  const t = useTranslations('users');
  const router = useRouter();
  const qc = useQueryClient();
  const [created, setCreated] = useState<{ user: User; tempPassword: string } | null>(null);

  return (
    <div>
      <Link href="/users" className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
        {t('title')}
      </Link>
      <PageHeader title={t('new')} description={t('newDescription')} />
      <Card className="p-5 sm:p-6">
        <UserForm
          isNew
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
        onOpenChange={(o) => !o && created && router.replace(`/users/${created.user.id}`)}
        title={t('createdTitle')}
        description={t('createdText')}
        footer={<Button onClick={() => created && router.replace(`/users/${created.user.id}`)}>{t('done')}</Button>}
      >
        {created && <CopySecret value={created.tempPassword} />}
      </Dialog>
    </div>
  );
}
