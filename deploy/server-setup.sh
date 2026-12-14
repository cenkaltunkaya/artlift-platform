#!/bin/bash
# Sunucu hazırlığı (root olarak, her yayında çalışır; tekrar çalıştırmak güvenlidir).
set -euo pipefail
SSH_PORT="${1:?ssh portu}"
. /etc/os-release
[ "$ID" = ubuntu ] || { echo "Ubuntu bekleniyordu, bulunan: $PRETTY_NAME"; exit 1; }
export DEBIAN_FRONTEND=noninteractive
mkdir -p /opt/artlift/releases /opt/artlift/backups
chmod 700 /opt/artlift

if [ ! -f /opt/artlift/.kurulum-tamam ]; then
  echo "== Paketler kuruluyor ($PRETTY_NAME)"
  apt-get update -q
  apt-get install -y -q docker.io docker-compose-v2 fail2ban ufw unattended-upgrades openssl
  systemctl enable --now docker
  # Bellek yetmezse derleme yarıda kalmasın
  if ! swapon --show | grep -q .; then
    fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
    grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
  # Güvenlik duvarı: yalnızca SSH, HTTP ve HTTPS
  ufw allow "${SSH_PORT}/tcp"
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw allow 443/udp
  ufw --force enable
  # Şifre deneme saldırılarına karşı: 5 hatalı denemede 1 saat engel
  cat > /etc/fail2ban/jail.d/sshd.local <<JAIL
[sshd]
enabled = true
port = ${SSH_PORT}
maxretry = 5
bantime = 1h
JAIL
  systemctl enable fail2ban && systemctl restart fail2ban
  touch /opt/artlift/.kurulum-tamam
fi

# Sunucuda üretilen gizli değerler (bir kez; sunucudan dışarı çıkmaz)
if [ ! -f /opt/artlift/.env.secrets ]; then
  umask 077
  {
    echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
    echo "APP_DB_PASSWORD=$(openssl rand -hex 24)"
    echo "JWT_SECRET=$(openssl rand -hex 32)"
    echo "ENCRYPTION_KEY=$(openssl rand -hex 32)"
  } > /opt/artlift/.env.secrets
fi
echo "== Sunucu hazır: $(docker --version)"
