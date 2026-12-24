import { notePermission } from '../lib/permission';
import { useQueryClient } from '@tanstack/react-query';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { Alert, Platform, Pressable, View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { useErrorText } from '../i18n';
import { centerSquare, PROFILE_PHOTO_PX } from '../lib/avatar';
import { Avatar } from '../ui/avatar';
import { T } from '../ui/theme';
import { Banner, Button, Row } from '../ui/kit';

type Msg = { tone: 'success' | 'danger'; text: string } | null;

/**
 * "Ben"deki profil fotoğrafı (23.12.2026; web Profilim ile aynı kural, docs/01 "Profil fotoğrafı"): kamera (ön kamera)
 * ya da galeri; telefonun kendi kare kırpma ekranı açılır, sonra 512×512 JPEG'e küçültülüp `POST /me/photo` ile yüklenir.
 * Galeri için izin istenmez (sistemin fotoğraf seçicisi yalnız seçilen fotoğrafı verir); fotoğraf galeriye yazılmaz.
 */
export function ProfilePhoto() {
  const { services, session, online } = useApp();
  const t = useTranslations('profile.photo');
  const tm = useTranslations('mobile.photo');
  const tc = useTranslations('mobile.common');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  if (session.status !== 'signedIn') return null;
  const user = session.me.user;
  const has = !!user.photoFileId;
  const native = Platform.OS !== 'web';

  const done = async (text: string) => {
    await services.session.reloadMe().catch(() => undefined);
    void qc.invalidateQueries({ queryKey: ['staff-options'] });
    setMsg({ tone: 'success', text });
  };

  const pick = async (from: 'camera' | 'gallery') => {
    setMsg(null);
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.9, exif: false };
    if (from === 'camera') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      notePermission('camera', !perm.granted, true);
      if (!perm.granted) return setMsg({ tone: 'danger', text: tm('cameraDenied') });
    }
    const r = from === 'camera' ? await ImagePicker.launchCameraAsync({ ...opts, cameraType: ImagePicker.CameraType.front }) : await ImagePicker.launchImageLibraryAsync(opts);
    const a = r.canceled ? null : r.assets[0];
    if (!a) return;
    setBusy(true);
    try {
      let img: { uri: string };
      try {
        // Kırpma ekranı tam kare vermezse ortadan kare; her durumda 512 px.
        const ctx = ImageManipulator.manipulate(a.uri);
        if (a.width && a.height && a.width !== a.height) ctx.crop(centerSquare(a.width, a.height));
        ctx.resize({ width: PROFILE_PHOTO_PX, height: PROFILE_PHOTO_PX });
        img = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.86 });
      } catch {
        return setMsg({ tone: 'danger', text: t('notImage') });
      }
      const form = new FormData();
      if (native) form.append('file', { uri: img.uri, name: 'profil.jpg', type: 'image/jpeg' } as unknown as Blob);
      else form.append('file', await (await fetch(img.uri)).blob(), 'profil.jpg');
      await services.api.request('/me/photo', { method: 'POST', form, timeoutMs: 60_000 });
      await done(t('saved'));
    } catch (e) {
      setMsg({ tone: 'danger', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await services.api.request('/me/photo', { method: 'DELETE' });
      await done(t('removed'));
    } catch (e) {
      setMsg({ tone: 'danger', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };

  const askRemove = () => {
    if (!native) return void remove();
    Alert.alert(t('removeTitle'), t('removeText'), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('remove'), style: 'destructive', onPress: () => void remove() },
    ]);
  };

  /** Fotoğrafa dokununca: telefonda kamera/galeri seçimi, web önizlemesinde doğrudan dosya seçimi. */
  const choose = () => {
    if (!native) return void pick('gallery');
    Alert.alert(has ? t('change') : t('upload'), undefined, [
      { text: tm('camera'), onPress: () => void pick('camera') },
      { text: tm('gallery'), onPress: () => void pick('gallery') },
      { text: t('cancel'), style: 'cancel' },
    ]);
  };

  const off = busy || !online;
  return (
    <View style={{ alignItems: 'center', gap: T.space.sm }} testID="profile-photo">
      <Pressable onPress={choose} disabled={off} accessibilityRole="button" accessibilityLabel={has ? t('change') : t('upload')} style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}>
        <Avatar user={user} size="2xl" testID="me-avatar" />
      </Pressable>
      <Row wrap style={{ justifyContent: 'center' }}>
        {native && <Button small variant="secondary" title={tm('camera')} onPress={() => void pick('camera')} disabled={off} testID="photo-camera" />}
        <Button small variant="secondary" title={native ? tm('gallery') : has ? t('change') : t('upload')} onPress={() => void pick('gallery')} disabled={off} loading={busy} testID="photo-gallery" />
        {has && <Button small variant="ghost" title={t('remove')} onPress={askRemove} disabled={off} testID="photo-remove" />}
      </Row>
      {!online && <Banner tone="warning" text={tc('needsConnection')} />}
      {msg && <Banner tone={msg.tone} text={msg.text} />}
    </View>
  );
}
