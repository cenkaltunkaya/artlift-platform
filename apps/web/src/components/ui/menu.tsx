'use client';
import { DropdownMenu as M } from 'radix-ui';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export const Menu = M.Root;
export const MenuTrigger = M.Trigger;

export function MenuContent({ children, align = 'end', className }: { children: ReactNode; align?: 'start' | 'end'; className?: string }) {
  return (
    <M.Portal>
      <M.Content
        align={align}
        sideOffset={6}
        className={cn('z-50 min-w-48 rounded-xl border border-line bg-surface p-1 shadow-lg', className)}
      >
        {children}
      </M.Content>
    </M.Portal>
  );
}

export function MenuItem({ children, onSelect, danger, icon, disabled, checked }: { children: ReactNode; onSelect?: () => void; danger?: boolean; icon?: ReactNode; disabled?: boolean; /** Verilirse aç/kapa satırı: açıkken sonda onay işareti. */ checked?: boolean }) {
  return (
    <M.Item
      onSelect={onSelect}
      disabled={disabled}
      className={cn(
        'flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm outline-none select-none max-sm:min-h-11 data-[disabled]:cursor-default data-[disabled]:opacity-50 data-[highlighted]:bg-canvas',
        danger && 'text-danger',
      )}
    >
      {icon && <span className="shrink-0 text-muted [&_svg]:size-4">{icon}</span>}
      {children}
      {checked && <Check className="ms-auto size-4 shrink-0 text-brand" aria-hidden />}
    </M.Item>
  );
}

export const MenuSeparator = () => <M.Separator className="my-1 h-px bg-line" />;
export const MenuLabel = ({ children }: { children: ReactNode }) => (
  <M.Label className="px-2.5 py-1.5 text-xs font-medium text-muted">{children}</M.Label>
);

export const MenuRadioGroup = M.RadioGroup;
export function MenuRadioItem({ value, children, icon }: { value: string; children: ReactNode; icon?: ReactNode }) {
  return (
    <M.RadioItem
      value={value}
      onSelect={(e) => e.preventDefault()}
      className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm outline-none select-none data-[highlighted]:bg-canvas data-[state=checked]:font-medium data-[state=checked]:text-brand"
    >
      {icon && <span className="text-muted [&>svg]:size-4">{icon}</span>}
      <span className="flex-1">{children}</span>
      <M.ItemIndicator>
        <Check className="size-4" aria-hidden />
      </M.ItemIndicator>
    </M.RadioItem>
  );
}
