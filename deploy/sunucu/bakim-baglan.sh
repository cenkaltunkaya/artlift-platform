#!/bin/bash
# Sunucu bakımı iş akışının bağlantı adımı (.github/workflows/sunucu-bakim.yml). Ortam: ISLEM, NEDEN, DEPLOY_SSH_KEY, SSHPASS.
set -o pipefail
case "$ISLEM" in teshis|onceki-surume-don) ;; *) echo "::error::Bilinmeyen işlem"; exit 2 ;; esac
echo "::notice title=$ISLEM::${NEDEN:-neden yazılmadı}"
set -a
# shellcheck disable=SC1091
. deploy/server.conf
set +a
mkdir -p ~/.ssh && chmod 700 ~/.ssh
if [ -n "$SSH_HOST_KEY" ]; then
  echo "[$SERVER_HOST]:$SERVER_PORT $SSH_HOST_KEY" > ~/.ssh/known_hosts
else
  ssh-keyscan -t ed25519 -p "$SERVER_PORT" "$SERVER_HOST" 2>/dev/null > ~/.ssh/known_hosts
fi
OPT=(-p "$SERVER_PORT" -o StrictHostKeyChecking=yes -o ConnectTimeout=20 -o ServerAliveInterval=30)
CMD=()
if [ -n "$DEPLOY_SSH_KEY" ]; then
  printf '%s\n' "$DEPLOY_SSH_KEY" > ~/.ssh/yayin && chmod 600 ~/.ssh/yayin
  if ssh -i ~/.ssh/yayin "${OPT[@]}" -o BatchMode=yes artlift@"$SERVER_HOST" "sudo -n -l /usr/local/sbin/artlift-bakim $ISLEM" >/dev/null 2>&1; then
    CMD=(ssh -i "$HOME/.ssh/yayin" "${OPT[@]}" -o BatchMode=yes "artlift@$SERVER_HOST" sudo /usr/local/sbin/artlift-bakim "$ISLEM")
  fi
fi
if [ ${#CMD[@]} -eq 0 ] && [ -n "$SSHPASS" ]; then
  sudo apt-get install -y -q sshpass >/dev/null
  # Bakım komutu henüz kurulmadıysa (ilk yayından önce) repodaki betik çalıştırılır.
  CMD=(sshpass -e ssh "${OPT[@]}" "root@$SERVER_HOST" bash -s -- "$ISLEM")
  exec 0< deploy/sunucu/artlift-bakim
fi
[ ${#CMD[@]} -gt 0 ] || { echo "::error::Sunucuya bağlanılamadı (DEPLOY_SSH_KEY veya SERVER_ROOT_PASSWORD gerekli)"; exit 1; }
"${CMD[@]}" 2>&1 | tee bakim.log
