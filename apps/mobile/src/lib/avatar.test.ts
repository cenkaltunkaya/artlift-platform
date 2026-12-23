import { describe, expect, it } from 'vitest';
import { absolutePhotoUrl, avatarFor, centerSquare, nameInitials, photoVersion, userPhotoPath } from './avatar';

describe('avatar yardımcıları', () => {
  it('baş harfler: "Emre K." → EK, tek kelime → ilk harf, Türkçe büyük harf', () => {
    expect(nameInitials('Emre K.')).toBe('EK');
    expect(nameInitials('  ilker ')).toBe('İ');
    expect(avatarFor({ id: 'u1', firstName: 'şule', lastName: 'ince' }).initials).toBe('Şİ');
  });

  it('fotoğraf yolu ?v= dosya kimliğiyle; fotoğrafı yoksa null', () => {
    expect(userPhotoPath({ id: 'u1', photoFileId: 'f9' })).toBe('/api/v1/users/u1/photo?v=f9');
    expect(userPhotoPath({ id: 'u1', photoFileId: null })).toBeNull();
    expect(avatarFor({ name: 'Emre K.', photoUrl: '/api/v1/users/u2/photo?v=f&e=1&s=x' }).path).toBe('/api/v1/users/u2/photo?v=f&e=1&s=x');
    expect(avatarFor({ name: 'Emre K.' }).path).toBeNull();
  });

  it('tam adres: API öneki iki kez yazılmaz; başka sunucuya giden adres kabul edilmez', () => {
    expect(absolutePhotoUrl('/api/v1/users/u1/photo?v=f', 'https://panel.artlift.com.tr/api/v1')).toBe('https://panel.artlift.com.tr/api/v1/users/u1/photo?v=f');
    expect(absolutePhotoUrl('/api/v1/users/u1/photo?v=f', 'http://localhost:4626/api/v1')).toBe('http://localhost:4626/api/v1/users/u1/photo?v=f');
    expect(absolutePhotoUrl('/api/v1/users/u1/photo?v=f', 'https://api.ornek.com')).toBe('https://api.ornek.com/api/v1/users/u1/photo?v=f');
    expect(absolutePhotoUrl('https://kotu.example/x.jpg', 'https://panel.artlift.com.tr/api/v1')).toBeNull();
    expect(absolutePhotoUrl('//kotu.example/x.jpg', 'https://panel.artlift.com.tr/api/v1')).toBeNull();
    expect(absolutePhotoUrl('https://panel.artlift.com.tr/api/v1/users/u1/photo?v=f', 'https://panel.artlift.com.tr/api/v1')).toBe('https://panel.artlift.com.tr/api/v1/users/u1/photo?v=f');
    expect(absolutePhotoUrl(null, 'https://panel.artlift.com.tr/api/v1')).toBeNull();
  });

  it('yükleme yanıtından sürüm; ortadan kare kırpma', () => {
    expect(photoVersion('/api/v1/users/u1/photo?v=abc-1')).toBe('abc-1');
    expect(photoVersion(null)).toBeNull();
    expect(centerSquare(1200, 800)).toEqual({ originX: 200, originY: 0, width: 800, height: 800 });
    expect(centerSquare(600, 900)).toEqual({ originX: 0, originY: 150, width: 600, height: 600 });
  });
});
