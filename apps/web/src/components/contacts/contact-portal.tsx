'use client';
import { useQueryClient } from '@tanstack/react-query';
import { DoorOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Select } from '@/components/ui/field';
import { Badge, Card, CardHeader } from '@/components/ui/misc';
import { post } from '@/lib/api';
import type { Contact, ContactLink } from '@/lib/contacts';
import { useErrorText } from '@/lib/errors';

const STATUS_TONE = { ACTIVE: 'success', PENDING: 'warning', INACTIVE: 'neutral' } as const;
type RoleKey = 'building_manager' | 'building_staff';

/**
 * Kişi kartında "Müşteri portalı" (20.12.2026, Cenk onayı): kişinin portal durumu ve "Portala ekle".
 * Ofis ekler, onay beklenmez; kişiye şifre belirleme SMS'i gider. Yalnız portal yönetimi yetkisi olana görünür.
 */
export function ContactPortalCard({ contact }: { contact: Contact }) {
  const t = useTranslations('contacts.portal');
  const tr = useTranslations('invites.roles');
  const [open, setOpen] = useState(false);
  const p = contact.portal ?? null;
  const taken = new Set((p?.places ?? []).map((x) => `${x.scopeType}:${x.scopeId}:${x.roleKey}`));
  const candidates = contact.links.filter((l) => !taken.has(`${l.type === 'customer' ? 'CUSTOMER' : 'BUILDING'}:${l.id}:building_manager`));
  const canAdd = !contact.archivedAt && !!contact.phone && !p?.staff && candidates.some((l) => !l.prospect);

  const note = p?.staff ? t('staff') : !contact.phone ? t('noPhone') : !contact.links.length ? t('noLinks') : null;

  return (
    <Card data-testid="contact-portal">
      <CardHeader
        title={t('title')}
        description={t('autoHint')}
        actions={
          canAdd ? (
            <Button variant="secondary" onClick={() => setOpen(true)}>
              <DoorOpen className="size-4" aria-hidden />
              {p?.places.length ? t('addMore') : t('add')}
            </Button>
          ) : undefined
        }
      />
      <div className="px-5 pt-4 pb-5 text-sm">
        {p && !p.staff ? (
          <div className="flex flex-col gap-2">
            <Badge tone={STATUS_TONE[p.status]} className="self-start">
              {t(`status.${p.status}`)}
            </Badge>
            <ul className="flex flex-col gap-1" data-testid="contact-portal-places">
              {p.places.map((x) => (
                <li key={`${x.scopeType}-${x.scopeId}-${x.roleKey}`}>
                  {t('placeLine', {
                    role: x.roleKey ? tr(x.roleKey as 'building_manager') : '—',
                    place: x.scopeType === 'CUSTOMER' ? `${x.place} (${t('allBuildings')})` : x.place,
                  })}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-muted">{note ?? t('notIn')}</p>
        )}
      </div>
      {open && <AddDialog contact={contact} links={candidates} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function AddDialog({ contact, links, onClose }: { contact: Contact; links: ContactLink[]; onClose: () => void }) {
  const t = useTranslations('contacts.portal');
  const tr = useTranslations('invites.roles');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const first = links.find((l) => !l.prospect)!;
  const [place, setPlace] = useState(`${first.type}:${first.id}`);
  const [role, setRole] = useState<RoleKey>(contact.kind === 'CARETAKER' && first.type === 'building' ? 'building_staff' : 'building_manager');
  const [busy, setBusy] = useState(false);
  const [type, id] = place.split(':') as ['customer' | 'building', string];
  const roleKey: RoleKey = type === 'customer' ? 'building_manager' : role;

  const save = async () => {
    setBusy(true);
    try {
      const wasIn = contact.portal?.status === 'ACTIVE';
      await post<Contact>(`/contacts/${contact.id}/portal`, { scopeType: type === 'customer' ? 'CUSTOMER' : 'BUILDING', scopeId: id, roleKey });
      void qc.invalidateQueries({ queryKey: ['contact'] });
      void qc.invalidateQueries({ queryKey: ['portal'] });
      toast.success(wasIn ? t('done', { name: contact.name }) : t('doneSms', { name: contact.name }));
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
      icon={<DoorOpen />}
      title={t('dialogTitle')}
      description={t('dialogDescription', { name: contact.name })}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save}>
            {t('add')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('place')}>
          {(fid) => (
            <Select id={fid} value={place} onChange={(e) => setPlace(e.target.value)}>
              {links.map((l) => (
                <option key={`${l.type}:${l.id}`} value={`${l.type}:${l.id}`} disabled={l.prospect}>
                  {l.prospect ? t('prospect', { name: l.name }) : t(l.type === 'customer' ? 'placeCustomer' : 'placeBuilding', { name: l.name })}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('role')} hint={type === 'customer' ? t('roleStaffHint') : undefined}>
          {(fid, d) => (
            <Select id={fid} aria-describedby={d} value={roleKey} onChange={(e) => setRole(e.target.value as RoleKey)} disabled={type === 'customer'}>
              <option value="building_manager">{tr('building_manager')}</option>
              <option value="building_staff">{tr('building_staff')}</option>
            </Select>
          )}
        </Field>
      </div>
    </Dialog>
  );
}
