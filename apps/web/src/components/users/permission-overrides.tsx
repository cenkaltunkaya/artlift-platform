'use client';
import type { Permission } from '@artlift/shared';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Check, Minus } from 'lucide-react';
import { MODULES, permissionsOf, usePermissionLabel } from '@/components/permissions/catalog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';

type Effect = 'GRANT' | 'REVOKE';
type Value = 'ROLE' | Effect;

/**
 * Kişiye özel izin istisnaları: rolün verdiğine ek izin (GRANT) veya rolden gelen izni kaldırma (REVOKE).
 */
export function PermissionOverrides({
  fromRoles,
  value,
  onSave,
  disabled,
  isOwner,
}: {
  fromRoles: Set<Permission>;
  value: { permission: Permission; effect: Effect }[];
  onSave: (v: { permission: Permission; effect: Effect }[]) => Promise<void>;
  disabled?: boolean;
  isOwner?: boolean;
}) {
  const t = useTranslations('users.overrides');
  const label = usePermissionLabel();
  const initial = new Map(value.map((o) => [o.permission, o.effect]));
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const dirty = draft.size !== initial.size || [...draft].some(([k, v]) => initial.get(k) !== v);

  if (isOwner) return <p className="text-sm text-muted">{t('ownerAll')}</p>;

  const set = (p: Permission, v: Value) => {
    const next = new Map(draft);
    if (v === 'ROLE') next.delete(p);
    else next.set(p, v);
    setDraft(next);
  };

  return (
    <div>
      <div className="flex flex-col gap-5">
        {MODULES.map((m) => (
          <div key={m}>
            <p className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">{label.module(m)}</p>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {permissionsOf(m).map((p) => {
                const v: Value = draft.get(p) ?? 'ROLE';
                const has = v === 'GRANT' || (v === 'ROLE' && fromRoles.has(p));
                return (
                  <li key={p} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <span className="flex items-center gap-2 text-sm">
                      <span className={cn('flex size-5 items-center justify-center rounded-full', has ? 'bg-success-soft text-success' : 'bg-canvas text-muted')}>
                        {has ? <Check className="size-3.5" aria-label={t('has')} /> : <Minus className="size-3.5" aria-label={t('hasNot')} />}
                      </span>
                      {label.permission(p)}
                    </span>
                    <div role="radiogroup" aria-label={label.permission(p)} className="flex shrink-0 gap-1 self-start rounded-lg bg-canvas p-0.5 sm:self-auto">
                      {(['ROLE', 'GRANT', 'REVOKE'] as const).map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          role="radio"
                          aria-checked={v === opt}
                          disabled={disabled || (opt === 'GRANT' && fromRoles.has(p)) || (opt === 'REVOKE' && !fromRoles.has(p))}
                          onClick={() => set(p, opt)}
                          className={cn(
                            'h-7 rounded-md px-2.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40',
                            v === opt
                              ? opt === 'GRANT'
                                ? 'bg-success text-white'
                                : opt === 'REVOKE'
                                  ? 'bg-danger text-white'
                                  : 'bg-surface text-ink shadow-sm'
                              : 'text-muted hover:text-ink',
                          )}
                        >
                          {t(opt === 'ROLE' ? (fromRoles.has(p) ? 'roleYes' : 'roleNo') : opt === 'GRANT' ? 'grant' : 'revoke')}
                        </button>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      {!disabled && (
        <div className="mt-5 flex justify-end gap-2">
          {dirty && (
            <Button variant="ghost" onClick={() => setDraft(initial)}>
              {t('reset')}
            </Button>
          )}
          <Button
            disabled={!dirty}
            loading={saving}
            onClick={async () => {
              setSaving(true);
              try {
                await onSave([...draft].map(([permission, effect]) => ({ permission, effect })));
              } finally {
                setSaving(false);
              }
            }}
          >
            {t('save')}
          </Button>
        </div>
      )}
    </div>
  );
}
