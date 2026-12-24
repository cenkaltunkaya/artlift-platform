'use client';
import { useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal, RotateCcw, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/field';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { Alert } from '@/components/ui/misc';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName, useDate } from '@/lib/format';

/** Ayrıntı uçlarının silinmiş kayıtta döndürdüğü alanlar ("Sil", docs/01 §3). */
export type DeletedFields = { deletedAt?: string | null; deletedBy?: { id: string; firstName: string; lastName: string } | null };

/**
 * "Sil" onay penceresi (isteğe bağlı gerekçe). Taslak teklif tamamen silinir; diğerleri listelerden kalkar,
 * stok/para etkisi geri alınır ve Yönetim > Silinenler'den geri getirilir.
 */
export function DeleteDialog({ open, onOpenChange, path, draft = false, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; path: string; draft?: boolean; onDone: () => void }) {
  const t = useTranslations('deleted');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await post<{ hard?: boolean } | null>(`${path}/delete`, { reason: reason.trim() });
      void qc.invalidateQueries();
      toast.success((r?.hard ?? draft) ? t('draftDeletedToast') : t('deletedToast'));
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
      onOpenChange={(o) => !busy && onOpenChange(o)}
      tone="danger"
      icon={<Trash2 />}
      title={t('confirmTitle')}
      description={draft ? t('confirmDraft') : t('confirmText')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button variant="danger" loading={busy} onClick={run} data-testid="delete-confirm">
            {t('delete')}
          </Button>
        </>
      }
    >
      <Field label={t('reason')} hint={t('reasonHint')}>
        {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}
      </Field>
    </Dialog>
  );
}

/** Ayrıntı sayfasındaki "Sil" düğmesi; başarıda listeye döner. */
export function DeleteButton({
  path,
  listHref,
  draft = false,
  size = 'md',
  className,
  iconOnly,
}: {
  path: string;
  listHref: string;
  draft?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  /** Satır içi kullanım: yalnız çöp kutusu ikonu; erişilebilir ad bu metin. */
  iconOnly?: string;
}) {
  const t = useTranslations('deleted');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      {iconOnly ? (
        <Button variant="ghost" size="sm" className={className} aria-label={iconOnly} title={iconOnly} onClick={() => setOpen(true)}>
          <Trash2 className="size-4 text-danger" aria-hidden />
        </Button>
      ) : (
        <Button variant="dangerOutline" size={size} className={className} onClick={() => setOpen(true)}>
          <Trash2 className="size-4" aria-hidden />
          {t('delete')}
        </Button>
      )}
      <DeleteDialog open={open} onOpenChange={setOpen} path={path} draft={draft} onDone={() => router.push(listHref)} />
    </>
  );
}

/**
 * 24.12.2026 denetim (ekran-masaustu-para-11): para kayıtlarında "Sil" ana düğmelerin yanında durmaz; "Diğer işlemler"
 * (üç nokta) menüsünün içindedir. Asıl yol "Geri al"dır. Yetki ve silmenin etkisi aynıdır.
 */
export function DeleteMenuButton({ path, listHref }: { path: string; listHref: string }) {
  const t = useTranslations('deleted');
  const tc = useTranslations('common');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="secondary" aria-label={tc('moreActions')} title={tc('moreActions')} data-testid="more-actions">
            <MoreHorizontal className="size-4" aria-hidden />
          </Button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem danger icon={<Trash2 />} onSelect={() => setOpen(true)}>
            {t('delete')}
          </MenuItem>
        </MenuContent>
      </Menu>
      <DeleteDialog open={open} onOpenChange={setOpen} path={path} onDone={() => router.push(listHref)} />
    </>
  );
}

/** Silinmiş kaydın ayrıntısında üst bant: kim, ne zaman; yetki varsa "Geri getir". */
export function DeletedBanner({ record, path, canRestore }: { record: DeletedFields; path: string; canRestore: boolean }) {
  const t = useTranslations('deleted');
  const d = useDate();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  if (!record.deletedAt) return null;
  const restore = async () => {
    setBusy(true);
    try {
      await post(`${path}/restore`);
      await qc.invalidateQueries();
      toast.success(t('restoredToast'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mb-4" data-testid="deleted-banner">
      <Alert tone="warning">
        <div className="flex flex-wrap items-center gap-3">
          <span className="min-w-0 flex-1">
            {t('banner', { who: record.deletedBy ? fullName(record.deletedBy) : t('someone'), when: d.dateTime(record.deletedAt) })}
          </span>
          {canRestore && (
            <Button size="sm" variant="secondary" loading={busy} onClick={restore}>
              <RotateCcw className="size-4" aria-hidden />
              {t('restore')}
            </Button>
          )}
        </div>
      </Alert>
    </div>
  );
}
