'use client';
import { useQuery } from '@tanstack/react-query';
import { FileBadge } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { BackLink } from '@/components/registry/back-link';
import { DocumentRows } from '@/components/staff/documents';
import { Card, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { StaffDocument } from '@/lib/staff';

/** Belgelerim (MYK, İSG, ehliyet...): süresi geçen kırmızı görünür. */
export default function MyDocumentsPage() {
  const t = useTranslations('hr.document');
  const tm = useTranslations('hr.me');
  const q = useQuery({
    queryKey: ['staff-documents', 'mine'],
    queryFn: () => api<StaffDocument[]>('/me/documents'),
  });
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href="/me">{tm('title')}</BackLink>
      </div>
      <PageHeader icon={<FileBadge />} title={t('mineTitle')} description={t('mineHint')} />
      <Card>{q.isLoading ? <Skeleton className="m-4 h-24" /> : <DocumentRows items={q.data ?? []} />}</Card>
    </div>
  );
}
