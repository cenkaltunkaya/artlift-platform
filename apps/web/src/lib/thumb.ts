/** Küçük fotoğraf kutusu için sunucunun 320 piksellik önizlemesi (web-kod-21). Asıl fotoğraf dokununca `MediaLink` ile açılır. */
export const thumbUrl = (url: string) => `${url}${url.includes('?') ? '&' : '?'}w=320`;
