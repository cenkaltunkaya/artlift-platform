/**
 * Açık pencerenin üstünde çıkan bildirime (kapat, yukarı it, "Geri al") dokunmak pencerenin dışına dokunmak sayılmaz:
 * bildirim kapanır, pencere ve yazılanlar yerinde kalır. Radix pencerelerinin `onInteractOutside`'ına verilir.
 */
export function keepOpenOnToast(e: Event) {
  if ((e.target as Element | null)?.closest?.('[data-sonner-toaster]')) e.preventDefault();
}
