'use client';
import { Check, Copy } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/** Geçici şifre gibi bir kez gösterilen bilgiyi kopyalanabilir biçimde gösterir. */
export function CopySecret({ value }: { value: string }) {
  const t = useTranslations('common');
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-lg border border-line bg-canvas p-1.5 ps-3">
      <code dir="ltr" className="flex-1 font-mono text-lg font-semibold tracking-wider select-all">
        {value}
      </code>
      <button
        type="button"
        className="inline-flex h-9 items-center gap-1.5 rounded-md bg-surface px-3 text-sm font-medium ring-1 ring-line hover:bg-canvas"
        onClick={async () => {
          await navigator.clipboard.writeText(value).catch(() => undefined);
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        }}
      >
        {done ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
        {done ? t('copied') : t('copy')}
      </button>
    </div>
  );
}
