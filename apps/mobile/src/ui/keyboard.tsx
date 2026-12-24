import { useEffect, useRef, useState, type RefObject } from 'react';
import { findNodeHandle, Keyboard, Platform, TextInput, type LayoutChangeEvent, type ScrollViewInstance, type ScrollViewProps } from 'react-native';
import { androidKeyboardPad } from './keyboard-pad';

/**
 * mobil-07 — klavye açılınca yazılan alan görünür kalsın (ortak ekran kalıbı `Screen` ve bakım formu kullanır).
 * - iOS: kaydırma alanı klavye kadar içeri çekilir ve odaktaki alan görünür yere kaydırılır (sistemin kendi davranışı).
 * - Android: pencere kendisi küçülmüyorsa içeriğin altına klavye kadar boşluk eklenir ve odaktaki alana kaydırılır.
 * Dönen `props` kaydırma alanına, `onLayout` onu saran kutuya verilir; `padBottom` içerik alt boşluğuna EKLENİR.
 */
export function useKeyboardScroll(ref?: RefObject<ScrollViewInstance | null>): { props: Partial<ScrollViewProps>; onLayout: (e: LayoutChangeEvent) => void; padBottom: number; scrollRef: RefObject<ScrollViewInstance | null> } {
  const own = useRef<ScrollViewInstance | null>(null);
  const scrollRef = ref ?? own;
  const full = useRef(0);
  const current = useRef(0);
  const [kb, setKb] = useState(0);
  const [pad, setPad] = useState(0);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', (e) => setKb(e.endCoordinates?.height ?? 0));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKb(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    // Pencerenin küçülüp küçülmediği klavye açıldıktan kısa süre sonra belli olur.
    const id = setTimeout(() => {
      const p = androidKeyboardPad({ fullHeight: full.current, currentHeight: current.current, keyboardHeight: kb });
      setPad(p);
      if (p > 0) {
        try {
          const input = TextInput.State.currentlyFocusedInput?.();
          const node = input ? findNodeHandle(input as never) : null;
          const responder = scrollRef.current as unknown as { scrollResponderScrollNativeHandleToKeyboard?: (n: number, offset: number, preventNegative: boolean) => void } | null;
          if (node) responder?.scrollResponderScrollNativeHandleToKeyboard?.(node, 96, true);
        } catch {
          /* kaydırma yardımcıdır; olmazsa kullanıcı elle kaydırır (boşluk eklendi) */
        }
      }
    }, 120);
    return () => clearTimeout(id);
  }, [kb, scrollRef]);

  const onLayout = (e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    current.current = h;
    if (h > full.current) full.current = h;
  };

  return {
    scrollRef,
    onLayout,
    padBottom: pad,
    props: {
      keyboardShouldPersistTaps: 'handled',
      ...(Platform.OS === 'ios' ? { automaticallyAdjustKeyboardInsets: true, keyboardDismissMode: 'interactive' as const } : {}),
    },
  };
}

/** mobil-19 — iOS'ta klavye yüksekliği (sabit alt bölümü klavyenin üstüne çıkarmak için). Android'de 0 döner. */
export function useIosKeyboardHeight(enabled: boolean): number {
  const [h, setH] = useState(0);
  useEffect(() => {
    if (!enabled || Platform.OS !== 'ios') return;
    const show = Keyboard.addListener('keyboardWillShow', (e) => setH(e.endCoordinates?.height ?? 0));
    const hide = Keyboard.addListener('keyboardWillHide', () => setH(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [enabled]);
  return h;
}
