/** "Ayşe Nur Yılmaz" → "Ayşe N. Y." (ilk ad tam, diğerleri baş harf); portaldaki teknisyen adı kuralıyla aynı. */
export function shortPersonName(full: string) {
  const [first, ...rest] = full.trim().split(/\s+/).filter(Boolean);
  if (!first) return '';
  return [first, ...rest.map((w) => `${w.slice(0, 1).toLocaleUpperCase('tr')}.`)].join(' ');
}
