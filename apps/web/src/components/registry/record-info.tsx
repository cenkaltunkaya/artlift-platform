'use client';
import { Info, Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Card, CardHeader } from '@/components/ui/misc';
import { hasUnsaved } from '@/lib/unsaved';

/**
 * Kayıt kartının "Bilgiler" bölümü (denetim 24.12.2026, ekran-masaustu-saha-09): bilgisayar ve yatay tablette cari,
 * bina ve asansör kartı düzenleme kutuları yerine okunur bilgi gösterir; boş alanlar yazılmaz. Düzenleme formu
 * "Düzenle" ile ayrı pencerede açılır (EditRecordDialog). Cari kartı telefonda da böyledir (26.12.2026); bina ve asansörde form telefonda sayfadadır.
 */
export function RecordInfoCard({ items, onEdit }: { items: { label: string; value: ReactNode; wide?: boolean }[]; onEdit?: () => void }) {
  const t = useTranslations('common');
  const filled = items.filter((i) => !!i.value);
  return (
    <Card data-testid="record-info">
      <CardHeader
        icon={<Info />}
        title={t('recordInfo')}
        actions={
          onEdit && (
            <Button size="sm" variant="ghost" onClick={onEdit}>
              <Pencil className="size-4" aria-hidden />
              {t('recordInfoEdit')}
            </Button>
          )
        }
      />
      <dl className="grid gap-x-6 gap-y-4 p-5 sm:grid-cols-2">
        {filled.map((i) => (
          <div key={i.label} className={i.wide ? 'min-w-0 sm:col-span-2' : 'min-w-0'}>
            <dt className="text-xs text-muted">{i.label}</dt>
            <dd className="mt-0.5 text-sm font-medium whitespace-pre-line">{i.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** Düzenleme formu ayrı pencerede. Kaydedilmemiş değişiklik varken kapatılırsa sorulur; dışarı tıklama kapatmaz. */
export function EditRecordDialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const t = useTranslations('common');
  return (
    <Dialog
      open={open}
      size="xl"
      icon={<Pencil />}
      title={title}
      outsideClose={false}
      flush
      onOpenChange={(o) => {
        if (o || (hasUnsaved() && !window.confirm(t('unsavedLeave')))) return;
        onClose();
      }}
    >
      {children}
    </Dialog>
  );
}
