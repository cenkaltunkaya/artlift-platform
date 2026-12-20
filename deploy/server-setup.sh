#!/bin/bash
# Sunucu hazırlığı (root olarak, her yayında çalışır; tekrar çalıştırmak güvenlidir).
#
#   server-setup.sh <ssh portu> [--yayin-anahtari "ssh-ed25519 AAAA..."] [--sifreli-girisi-kapat]
#
# Aşama 15 (docs/02-mimari.md 15.6): yayın kullanıcısı + anahtar, SSH sertleştirme (şifreli girişi kapatma ancak
# bayrakla ve anahtarla bağlanılmışken), fail2ban, otomatik güvenlik güncellemeleri (yeniden başlatma pazar 04:00),
# kayıt sınırları, yedek betikleri ve zamanlayıcıları.
set -euo pipefail
SSH_PORT="${1:?ssh portu}"
shift
YAYIN_ANAHTARI=""
SIFRE_KAPAT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --yayin-anahtari) YAYIN_ANAHTARI="${2:-}"; shift 2 ;;
    --sifreli-girisi-kapat) SIFRE_KAPAT=1; shift ;;
    *) echo "Bilinmeyen seçenek: $1"; exit 2 ;;
  esac
done
BURASI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. /etc/os-release
[ "$ID" = ubuntu ] || { echo "Ubuntu bekleniyordu, bulunan: $PRETTY_NAME"; exit 1; }
export DEBIAN_FRONTEND=noninteractive
mkdir -p /opt/artlift/releases /opt/artlift/backups
chmod 700 /opt/artlift /opt/artlift/backups

if [ ! -f /opt/artlift/.kurulum-tamam ]; then
  echo "== Paketler kuruluyor ($PRETTY_NAME)"
  apt-get update -q
  apt-get install -y -q docker.io docker-compose-v2 fail2ban ufw unattended-upgrades openssl
  systemctl enable --now docker
  # Bellek yetmezse derleme yarıda kalmasın
  if [ -z "$(swapon --show)" ]; then
    fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
    grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
  # Güvenlik duvarı: yalnızca SSH, HTTP ve HTTPS
  ufw allow "${SSH_PORT}/tcp"
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw allow 443/udp
  ufw --force enable
  touch /opt/artlift/.kurulum-tamam
fi

# --- Aşama 15 paketleri (yedek: jq, gpg, rsync, python3 imza denetimi)
eksik=()
for p in jq gnupg rsync python3 unattended-upgrades fail2ban; do
  dpkg -s "$p" >/dev/null 2>&1 || eksik+=("$p")
done
if [ ${#eksik[@]} -gt 0 ]; then
  echo "== Ek paketler: ${eksik[*]}"
  apt-get update -q
  apt-get install -y -q "${eksik[@]}"
fi

# --- fail2ban: SSH (5 hatalı denemede 1 saat) + tekrar eden saldırgana 1 hafta
cat > /etc/fail2ban/jail.d/sshd.local <<JAIL
[sshd]
enabled = true
port = ${SSH_PORT}
maxretry = 5
bantime = 1h

[recidive]
enabled = true
bantime = 1w
findtime = 1d
maxretry = 3
JAIL
systemctl enable fail2ban >/dev/null 2>&1
systemctl reload-or-restart fail2ban

# --- Otomatik güvenlik güncellemeleri; yeniden başlatma yalnız pazar 04:00 (artlift-yeniden-baslat.timer)
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
APT
cat > /etc/apt/apt.conf.d/52artlift-unattended <<'APT'
// Aşama 15: yalnız güvenlik deposu (Ubuntu varsayılanı); kendiliğinden yeniden başlatma kapalı,
// gerekiyorsa pazar 04:00'te artlift-yeniden-baslat.timer başlatır.
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
APT

# --- Sistem kayıtları en çok 500 MB (Docker kapsayıcı kayıtları docker-compose.yml'de sınırlı)
mkdir -p /etc/systemd/journald.conf.d
yeni_journal=$'[Journal]\nSystemMaxUse=500M\nMaxRetentionSec=1month\n'
if [ "$(cat /etc/systemd/journald.conf.d/artlift.conf 2>/dev/null)" != "${yeni_journal%$'\n'}" ]; then
  printf '%s' "$yeni_journal" > /etc/systemd/journald.conf.d/artlift.conf
  systemctl restart systemd-journald
fi

# --- Yayın kullanıcısı (şifresiz; yalnız anahtarla girer, sudo ile yalnız artlift-yayinla ve artlift-bakim)
if ! id artlift >/dev/null 2>&1; then
  echo "== Yayın kullanıcısı oluşturuluyor: artlift"
  useradd --create-home --shell /bin/bash artlift
  passwd -l artlift >/dev/null
fi
install -d -m 700 -o artlift -g artlift /home/artlift/.ssh /home/artlift/gelen
if [ -n "$YAYIN_ANAHTARI" ]; then
  case "$YAYIN_ANAHTARI" in
    ssh-ed25519\ * | ssh-rsa\ * | ecdsa-sha2-*) ;;
    *) echo "Geçersiz yayın anahtarı"; exit 2 ;;
  esac
  printf '%s\n' "$YAYIN_ANAHTARI" > /home/artlift/.ssh/authorized_keys.yeni
  if ! cmp -s /home/artlift/.ssh/authorized_keys.yeni /home/artlift/.ssh/authorized_keys 2>/dev/null; then
    echo "== Yayın anahtarı güncellendi"
  fi
  install -m 600 -o artlift -g artlift /home/artlift/.ssh/authorized_keys.yeni /home/artlift/.ssh/authorized_keys
  rm -f /home/artlift/.ssh/authorized_keys.yeni
fi
install -m 755 -o root -g root "$BURASI/sunucu/artlift-yayinla" /usr/local/sbin/artlift-yayinla
install -m 755 -o root -g root "$BURASI/sunucu/artlift-bakim" /usr/local/sbin/artlift-bakim
printf '%s\n' 'artlift ALL=(root) NOPASSWD: /usr/local/sbin/artlift-yayinla' \
  'artlift ALL=(root) NOPASSWD: /usr/local/sbin/artlift-bakim teshis, /usr/local/sbin/artlift-bakim onceki-surume-don' > /etc/sudoers.d/artlift.yeni
chmod 440 /etc/sudoers.d/artlift.yeni
if visudo -cqf /etc/sudoers.d/artlift.yeni; then
  mv -f /etc/sudoers.d/artlift.yeni /etc/sudoers.d/artlift
else
  rm -f /etc/sudoers.d/artlift.yeni
  echo "UYARI: sudoers denetimi geçmedi; yayın kullanıcısı yetkisi kurulmadı"
fi

# --- SSH sertleştirme. 00- ile bulut imajındaki 50-cloud-init.conf'tan (PasswordAuthentication yes) önce okunur.
# Şifreli giriş ve root girişi YALNIZ --sifreli-girisi-kapat ile kapanır (iş akışı bunu ancak anahtarla bağlandığında
# ve SSH_SIFRE_KAPAT=true iken geçer). sshd -t geçmezse eski ayar geri konur.
sshd_ayar=/etc/ssh/sshd_config.d/00-artlift.conf
[ -f "$sshd_ayar" ] && cp -p "$sshd_ayar" "$sshd_ayar.onceki"
{
  echo "# Aşama 15 (deploy/server-setup.sh). Elle değiştirmeyin; her yayında yeniden yazılır."
  echo "PubkeyAuthentication yes"
  echo "MaxAuthTries 3"
  echo "LoginGraceTime 30"
  echo "X11Forwarding no"
  if [ -n "$SIFRE_KAPAT" ] || grep -q '^PasswordAuthentication no' "$sshd_ayar.onceki" 2>/dev/null; then
    if [ -s /home/artlift/.ssh/authorized_keys ]; then
      echo "PasswordAuthentication no"
      echo "KbdInteractiveAuthentication no"
      echo "PermitRootLogin no"
      echo "AllowUsers artlift"
    else
      echo "UYARI: yayın anahtarı yok; şifreli giriş açık bırakıldı" >&2
    fi
  fi
} > "$sshd_ayar"
chmod 644 "$sshd_ayar"
if sshd -t 2>/dev/null; then
  if ! cmp -s "$sshd_ayar" "$sshd_ayar.onceki" 2>/dev/null; then
    systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true
    grep -q '^PasswordAuthentication no' "$sshd_ayar" && echo "== SSH: şifreli ve root girişi kapatıldı (yalnız artlift + anahtar)"
  fi
else
  echo "UYARI: SSH ayarı denetimi geçmedi; önceki ayar geri kondu"
  if [ -f "$sshd_ayar.onceki" ]; then mv -f "$sshd_ayar.onceki" "$sshd_ayar"; else rm -f "$sshd_ayar"; fi
fi
rm -f "$sshd_ayar.onceki"

# Sunucuda üretilen gizli değerler (bir kez; sunucudan dışarı çıkmaz, yalnız şifreli yedeğin içinde)
umask 077
if [ ! -f /opt/artlift/.env.secrets ]; then
  {
    echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
    echo "APP_DB_PASSWORD=$(openssl rand -hex 24)"
    echo "JWT_SECRET=$(openssl rand -hex 32)"
    echo "ENCRYPTION_KEY=$(openssl rand -hex 32)"
  } > /opt/artlift/.env.secrets
fi
# Aşama 15: panelden geri dönüş isteğinin imza anahtarı
grep -q '^BACKUP_REQUEST_SECRET=' /opt/artlift/.env.secrets || echo "BACKUP_REQUEST_SECRET=$(openssl rand -hex 32)" >> /opt/artlift/.env.secrets

# --- Yedek parolası: GitHub'daki BACKUP_PASSPHRASE (.gelen) varsa o; değiştiyse eskisi saklanır (eski yedekler açılsın).
cd /opt/artlift
if [ -s .yedek-parolasi.gelen ]; then
  if [ -s .yedek-parolasi ] && ! cmp -s .yedek-parolasi.gelen .yedek-parolasi; then
    mv .yedek-parolasi ".yedek-parolasi.eski-$(date +%Y%m%d%H%M%S)"
    echo "== Yedek parolası değişti (eskisi sunucuda saklandı; eski yedekler açılabilir)"
  fi
  mv -f .yedek-parolasi.gelen .yedek-parolasi
fi
rm -f .yedek-parolasi.gelen
if [ ! -s .yedek-parolasi ]; then
  openssl rand -base64 48 | tr -d '\n' > .yedek-parolasi
  echo "UYARI: GitHub'da BACKUP_PASSPHRASE tanımlı değil; yedek parolası sunucuda üretildi. Sahibin Bitwarden'ına ve kasasına bir kopyası alınmalı (docs/03-yapilacaklar.md)."
fi
if [ "$(head -c 200 .yedek-parolasi | wc -c)" -lt 20 ]; then
  echo "UYARI: yedek parolası 20 karakterden kısa; Bitwarden'ın parola üreticisiyle daha uzun bir parola önerilir."
fi
chmod 600 .yedek-parolasi .yedek-parolasi.eski-* .yedek-kopya-anahtari 2>/dev/null || true
umask 022

# --- Yedek ve bakım: betikler, dizinler, bakım sayfası, zamanlayıcılar
bash "$BURASI/sunucu/kur.sh"

echo "== Sunucu hazır: $(docker --version)"
