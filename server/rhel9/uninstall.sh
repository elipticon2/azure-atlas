#!/bin/bash
# Removes Azure Atlas. Settings and certificates stay in /etc/azure-atlas unless --purge is given.
set -euo pipefail
((EUID == 0)) || { echo 'Run this with sudo.' >&2; exit 1; }

systemctl disable --now azure-atlas 2>/dev/null || true
rm -f /etc/systemd/system/azure-atlas.service
systemctl daemon-reload
rm -rf /opt/azure-atlas
if [[ ${1:-} == --purge ]]; then
  rm -rf /etc/azure-atlas
  userdel azure-atlas 2>/dev/null || true
  echo 'Azure Atlas, its settings and its certificate are removed.'
else
  echo 'Azure Atlas is removed. Its settings and certificate are still in /etc/azure-atlas.'
fi
echo 'Node.js and any open firewall ports were left as they are.'
