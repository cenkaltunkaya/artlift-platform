/**
 * mobil-19 — konuşma gibi "sonu önemli" listelerde kaydırma kararı (saf; testli).
 * İlk kez içerik geldiğinde ('jump') canlandırmasız en alta atlanır; sonra sayı her arttığında ('animate') yeni
 * kayda inilir. Sayı aynı kaldıysa ya da azaldıysa (yenileme) kullanıcının durduğu yer bozulmaz.
 */
export function stickMove(seen: number, next: number | undefined): 'jump' | 'animate' | null {
  if (next === undefined || next <= 0) return null;
  if (seen <= 0) return 'jump';
  return next > seen ? 'animate' : null;
}
