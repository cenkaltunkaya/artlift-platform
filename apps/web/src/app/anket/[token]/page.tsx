'use client';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, Send, Star } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { use, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { Button } from '@/components/ui/button';
import { Field, Textarea } from '@/components/ui/field';
import { Alert, Skeleton } from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDay } from '@/lib/quotes';

type Info = { company: string; building: string; elevator: string; number: string; resolvedOn: string | null; answered: boolean; rating: number | null; expired: boolean };

/**
 * Ar-Ge tur 11: bina yöneticisine SMS ile giden memnuniyet anketi (oturumsuz, tek soru). 1–5 yıldız + isteğe bağlı
 * yorum; tek kez gönderilir. Bağlantının süresi dolmuşsa ya da yanıtlanmışsa bilgi gösterilir.
 */
export default function SurveyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const t = useTranslations('survey');
  const day = useDay();
  const errorText = useErrorText();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const info = useQuery({ queryKey: ['survey', token], queryFn: () => api<Info>(`/public/surveys/${encodeURIComponent(token)}`), retry: false });

  const send = async () => {
    if (!rating) {
      setError(t('pickRating'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await post(`/public/surveys/${encodeURIComponent(token)}`, { rating, comment });
      setDone(true);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'SURVEY_ALREADY_ANSWERED') void info.refetch();
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (info.isLoading)
    return (
      <AuthShell title={t('title')}>
        <Skeleton className="h-40" />
      </AuthShell>
    );
  if (!info.data)
    return (
      <AuthShell title={t('invalidTitle')} subtitle={t('invalidText')}>
        <span />
      </AuthShell>
    );
  const i = info.data;
  if (done || i.answered)
    return (
      <AuthShell title={t('thanksTitle')} subtitle={t('thanksText', { company: i.company })}>
        <Alert tone="success">
          <span className="flex items-center gap-2">
            <CircleCheck className="size-4 shrink-0" aria-hidden />
            {t('answered')}
          </span>
        </Alert>
      </AuthShell>
    );
  if (i.expired)
    return (
      <AuthShell title={t('expiredTitle')} subtitle={t('expiredText', { company: i.company })}>
        <span />
      </AuthShell>
    );
  return (
    <AuthShell title={t('title')} subtitle={t('subtitle', { company: i.company })}>
      <div className="flex flex-col gap-5">
        <p className="rounded-lg border border-line bg-canvas px-4 py-3 text-sm">
          <strong className="font-semibold">
            {i.building} · {i.elevator}
          </strong>
          <span className="block text-muted">{i.resolvedOn ? t('faultOn', { number: i.number, date: day(i.resolvedOn) }) : i.number}</span>
        </p>
        <fieldset>
          <legend className="mb-2 text-base font-medium">{t('question')}</legend>
          <div role="radiogroup" aria-label={t('question')} className="flex gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={rating === n}
                aria-label={t('starLabel', { n })}
                data-testid={`survey-star-${n}`}
                onClick={() => setRating(n)}
                className="grid size-12 place-items-center rounded-lg focus-visible:outline-2 focus-visible:outline-brand"
              >
                <Star className={`size-9 ${n <= rating ? 'fill-warning text-warning' : 'text-line'}`} aria-hidden />
              </button>
            ))}
          </div>
          {rating > 0 && <p className="mt-1 text-sm text-muted">{t(`ratingText.${rating as 1 | 2 | 3 | 4 | 5}`)}</p>}
        </fieldset>
        <Field label={t('comment')} hint={t('commentHint')}>
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />}
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button className="h-12 text-base" loading={busy} onClick={() => void send()}>
          <Send className="size-5" aria-hidden />
          {t('send')}
        </Button>
      </div>
    </AuthShell>
  );
}
