#!/bin/bash
# Installs or upgrades Azure Atlas on RHEL 9. Settings and certificates that are already there are kept.
set -euo pipefail

APP=/opt/azure-atlas
CONF=/etc/azure-atlas
UNIT=/etc/systemd/system/azure-atlas.service
FILES="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  cat <<'TEXT'
Usage: sudo ./install.sh [options]
  --cert FILE --key FILE   Use this certificate (PEM, with any intermediates) and its private key
  --name HOST              Host name for the self-signed certificate (default: this server's name)
  --port PORT              Use this https port instead of 443, without the redirect on port 80
  --no-firewall            Do not open ports in firewalld
TEXT
}
fail() { echo "Error: $*" >&2; exit 1; }
step() { echo "==> $*"; }

cert='' key='' name='' port='' firewall=yes
while (($#)); do
  case $1 in
    --cert | --key | --name | --port)
      [[ -n ${2:-} ]] || fail "$1 needs a value."
      printf -v "${1#--}" '%s' "$2"
      shift 2
      ;;
    --no-firewall) firewall=no; shift ;;
    -h | --help) usage; exit ;;
    *) usage >&2; fail "Unknown option: $1" ;;
  esac
done

# Check everything first, so that a mistake changes nothing.
((EUID == 0)) || fail 'Run this with sudo.'
. /etc/os-release
[[ ${VERSION_ID%%.*} == 9 && " $ID ${ID_LIKE:-} " == *' rhel '* ]] || fail "This needs RHEL 9 or a rebuild of it, not ${PRETTY_NAME:-this system}."
[[ -z $port ]] || { [[ $port =~ ^[1-9][0-9]{0,4}$ ]] && ((port <= 65535)); } || fail "Not a port number: $port"
[[ -z $name || $name =~ ^[A-Za-z0-9.-]+$ ]] || fail "Not a host name: $name"
[[ -n $cert && -n $key || -z $cert && -z $key ]] || fail 'Give --cert and --key together.'
if [[ -n $cert ]]; then
  [[ -r $cert && -r $key ]] || fail 'Cannot read the certificate or key file.'
  of_cert=$(openssl x509 -in "$cert" -noout -pubkey 2>/dev/null) || fail "Not a PEM certificate: $cert"
  of_key=$(openssl pkey -in "$key" -passin pass: -pubout 2>/dev/null) || fail "Not a PEM private key, or it has a passphrase: $key"
  [[ $of_cert == "$of_key" ]] || fail 'The certificate and key do not belong together.'
fi

node_ok() { [[ -x /usr/bin/node ]] && /usr/bin/node -e 'const [a, b] = process.versions.node.split("."); process.exit(a > 22 || (a == 22 && b >= 21) ? 0 : 1)'; }
if [[ ! -x /usr/bin/node ]]; then
  step 'Installing Node.js 24 from the RHEL AppStream repository'
  dnf -y module enable nodejs:24
  dnf -y --setopt=install_weak_deps=False install nodejs
fi
node_ok || fail "Node.js 22.21 or newer is needed, but /usr/bin/node is $(/usr/bin/node -v 2>/dev/null || echo missing). See \"Node.js is too old\" in INSTALL.md."

step "Copying Atlas to $APP"
new=$(mktemp -d "$APP.XXXXXX")
trap 'rm -rf "$new"' EXIT
cp -r "$FILES"/{server.mjs,public,INSTALL.md,uninstall.sh} "$new"
chown -R root:root "$new"
chmod -R u=rwX,go=rX "$new"
rm -rf "$APP"
mv "$new" "$APP"

id azure-atlas >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir / --shell /sbin/nologin --comment 'Azure Atlas' azure-atlas

install -d -m 755 "$CONF"
[[ -d $CONF/tls ]] || install -d -m 700 "$CONF/tls"
[[ -e $CONF/azure-atlas.env ]] || install -m 644 "$FILES/azure-atlas.env" "$CONF/azure-atlas.env"
if [[ -n $port ]]; then
  sed -i -e "s/^PORT=.*/PORT=$port/" -e 's/^HTTP_PORT=.*/HTTP_PORT=/' "$CONF/azure-atlas.env"
fi

if [[ -n $cert ]]; then
  step 'Installing your certificate'
  install -m 644 "$cert" "$CONF/tls/server.crt"
  install -m 600 "$key" "$CONF/tls/server.key"
elif [[ ! -e $CONF/tls/server.crt || ! -e $CONF/tls/server.key ]]; then
  name=${name:-$(hostname -f 2>/dev/null || uname -n)}
  step "Making a self-signed certificate for $name (browsers will warn about it)"
  names="DNS:$name"
  for address in $(hostname -I 2>/dev/null || true); do names+=",IP:$address"; done
  (umask 077 && openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj "/CN=${name:0:64}" -addext "subjectAltName=$names" \
    -keyout "$CONF/tls/server.key" -out "$CONF/tls/server.crt" 2>/dev/null) || fail 'openssl could not make the certificate.'
fi

install -m 644 "$FILES/azure-atlas.service" "$UNIT"
if command -v restorecon >/dev/null; then restorecon -RF "$APP" "$CONF" "$UNIT"; fi

setting() { sed -n "s/^$1=\([0-9]*\).*/\1/p" "$CONF/azure-atlas.env" | tail -1; }
https=$(setting PORT); https=${https:-443}
http=$(setting HTTP_PORT)

step 'Starting the service'
systemctl daemon-reload
systemctl enable --quiet azure-atlas
systemctl restart azure-atlas
for _ in {1..20}; do
  sleep 0.5
  # The certificate is not checked: this only asks whether our own service answers.
  if curl -fsk -o /dev/null --noproxy '*' --max-time 2 "https://localhost:$https/"; then up=yes; break; fi
done
if [[ -z ${up:-} ]]; then
  journalctl -u azure-atlas -n 15 --no-pager >&2 || true
  fail 'Atlas is installed but does not answer. The log above says why; see also "If something goes wrong" in INSTALL.md.'
fi

if [[ $firewall == yes ]] && systemctl is-active --quiet firewalld; then
  step "Opening port $https${http:+ and $http} in firewalld"
  for open in "$https" $http; do
    firewall-cmd --quiet --permanent --add-port="$open/tcp"
    firewall-cmd --quiet --add-port="$open/tcp"
  done
fi

host=$(openssl x509 -in "$CONF/tls/server.crt" -noout -ext subjectAltName 2>/dev/null | grep -o 'DNS:[^,]*' | head -1 | cut -c5-) || true
suffix=''; [[ $https == 443 ]] || suffix=":$https"
echo
echo "Azure Atlas is running at https://${host:-$(uname -n)}$suffix"
