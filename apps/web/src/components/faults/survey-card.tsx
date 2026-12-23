'use client';
import { SURVEY_LOW_RATING } from '@artlift/shared';
import { MessageSquareHeart, Star } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge, Card, CardHeader } from '@/components/ui/misc';
import type { FaultSurveyView } from '@/lib/faults';
import { useDate } from '@/lib/format';

/** 1–5 yıldız (salt okunur). Ekran okuyucuya "5 üzerinden 4" okunur. */
export function Stars({ value, label }: { value: number; label: string }) {
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={label}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} className={`size-4 ${i <= value ? 'fill-warning text-warning' : 'text-line'}`} aria-hidden />
      ))}
    </span>
  );
}

/** Ar-Ge tur 11: arıza ayrıntısında memnuniyet anketinin durumu, puanı ve yorumu (yalnız ofis görür). */
export function FaultSurveyCard({ survey }: { survey: FaultSurveyView }) {
  const t = useTranslations('faults.survey');
  const d = useDate();
  const low = survey.rating !== null && survey.rating <= SURVEY_LOW_RATING;
  return (
    <Card>
      <CardHeader
        icon={<MessageSquareHeart />}
        title={t('title')}
        actions={<Badge tone={survey.status === 'ANSWERED' ? (low ? 'danger' : 'success') : 'neutral'}>{t(`status.${survey.status}`)}</Badge>}
      />
      <div data-testid="fault-survey" className="flex flex-col gap-2 p-5 text-sm">
        {survey.status === 'ANSWERED' && survey.rating !== null ? (
          <>
            <p className="flex flex-wrap items-center gap-2">
              <Stars value={survey.rating} label={t('ratingOf', { rating: survey.rating })} />
              <span className="font-medium">{t('ratingOf', { rating: survey.rating })}</span>
              <span className="text-muted">· {d.dateTime(survey.answeredAt)}</span>
            </p>
            {survey.comment ? <p className="rounded-lg bg-canvas px-4 py-3">{survey.comment}</p> : <p className="text-muted">{t('noComment')}</p>}
          </>
        ) : (
          <p className="text-muted">{t(survey.status === 'EXPIRED' ? 'expiredText' : 'waitingText', { date: d.dateTime(survey.sentAt) })}</p>
        )}
      </div>
    </Card>
  );
}
