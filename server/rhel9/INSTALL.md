# Install Azure Atlas on RHEL 9

This runs Atlas on your own server instead of Cloudflare. It is one small Node.js service, managed by systemd, that serves
the page over HTTPS and passes requests on to Azure. It has no database and stores no tokens.

```
Browser  --https-->  Atlas on your server  --https-->  management.azure.com
Browser  --https (Private mode)--------------------->  management.azure.com
```

## What you need

- RHEL 9 with `sudo`. A server with 1 CPU and 1 GB of memory is plenty.
- The RHEL AppStream repository, for Node.js 24. Node.js 22.21 or newer also works if it is already installed.
- Outbound HTTPS from the server to `management.azure.com`, directly or through a proxy.
- Ports 443 and 80 free, or another port of your choice.
- Recommended: a DNS name for the server, and a certificate for it that your users' browsers trust.

**Who can use it:** Atlas has no login. Anyone who can reach the server can open the page, but they need their own Azure
token to load anything. Limit who can reach it with your firewall or network.

## Install

1. Copy the package to the server:

   ```bash
   scp azure-atlas-0.1.0-rhel9.tar.gz you@server:
   ```

2. On the server, unpack it:

   ```bash
   tar xzf azure-atlas-0.1.0-rhel9.tar.gz
   ```

   ```bash
   cd azure-atlas-0.1.0-rhel9
   ```

3. Run the installer with **one** of these:

   With your own certificate. Put the server's certificate first in the file, followed by any intermediates. The key must
   not have a passphrase.

   ```bash
   sudo ./install.sh --cert /path/to/server.crt --key /path/to/server.key
   ```

   Without one, to try it out. This makes a self-signed certificate for a year, and browsers will warn about it.

   ```bash
   sudo ./install.sh --name atlas.example.com
   ```

   On another port, add `--port 8443`. This leaves port 80 alone. Add `--no-firewall` to manage the firewall yourself.

The installer checks everything first, installs Node.js if it is missing, starts the service, opens the ports in firewalld
if that is running, and prints the address.

## Check it

```bash
systemctl status azure-atlas
```

Open the address in a browser and choose **Use sample data**. Then check that the server can reach Azure:

```bash
curl -sk -X POST https://localhost/api/resources -H 'Authorization: Bearer test' -d '{"scope":{"subscriptionId":"11111111-2222-3333-4444-555555555555"}}'
```

`InvalidAuthenticationToken` is the right answer: Azure was reached and refused the made-up token.
`AzureUnreachable` means the server cannot get to Azure; see below. Add the port if it is not 443, as in `https://localhost:8443`.

To load real resources, get a token with `az account get-access-token --resource https://management.azure.com` and paste
it into the page.

## Settings

Edit `/etc/azure-atlas/azure-atlas.env`, then run `sudo systemctl restart azure-atlas`.

| Setting | Meaning |
|---|---|
| `PORT` | The https port. Normally 443. |
| `HTTP_PORT` | Sends http visitors to https. Normally 80. Empty turns it off. |
| `HOST` | Listen on this address only. Empty means all of them. |
| `HTTPS_PROXY` | The proxy to use for reaching Azure, such as `http://proxy.example.com:3128`. |

If you change a port here, open it in the firewall too:

```bash
sudo firewall-cmd --permanent --add-port=8443/tcp
```

```bash
sudo firewall-cmd --reload
```

There is no plain http mode, because the page sends Azure tokens.

**Private mode** needs each user's browser to reach `management.azure.com` itself. `HTTPS_PROXY` on the server does not apply to it.

## Renew the certificate

Run the installer again with the new files:

```bash
sudo ./install.sh --cert /path/to/new.crt --key /path/to/new.key
```

Or, if a tool renews it for you, have it replace `/etc/azure-atlas/tls/server.crt` and `server.key`, then run
`sudo systemctl restart azure-atlas`. Starting the service also sets who may read them.

## Upgrade

Unpack the new package and run `sudo ./install.sh`. Your settings and certificate are kept, and Atlas is away for a second or two.

Node.js gets its security updates from `sudo dnf upgrade`. Restart Atlas afterwards to use them.

## Remove

```bash
sudo /opt/azure-atlas/uninstall.sh
```

This keeps `/etc/azure-atlas`. Add `--purge` to delete your settings, certificate, key and the `azure-atlas` user as well. Node.js and firewall
ports are left as they are.

## If something goes wrong

Start with the log:

```bash
sudo journalctl -u azure-atlas -n 50
```

| What you see | What to do |
|---|---|
| `EADDRINUSE` | Another program has the port. `sudo ss -ltnp` shows which. Use `--port 8443`, or stop the other program. |
| Works on the server, not from other computers | Check the firewall: `sudo firewall-cmd --list-ports`. Check any network firewall in between. |
| `AzureUnreachable` | Test with `curl -sI https://management.azure.com`. If you need a proxy, set `HTTPS_PROXY`. |
| `AzureUnreachable`, and your proxy inspects HTTPS | Copy its CA certificate to `/etc/pki/ca-trust/source/anchors/`, run `sudo update-ca-trust`, restart Atlas. |
| The browser warns about the certificate | Expected when self-signed. Install a certificate your browsers trust. |
| `ENOENT` and a file in `/etc/azure-atlas/tls` | The certificate or key is missing. Run the installer again. |
| SELinux denials | `sudo ausearch -m avc -ts recent` shows them. `sudo restorecon -RF /opt/azure-atlas /etc/azure-atlas` resets the labels. |

### Node.js is too old

The installer does not replace a Node.js that is already there, because other programs may use it. If none do:

```bash
sudo dnf module switch-to nodejs:24
```

Then run the installer again.

### No access to the RHEL repositories

Install the `nodejs` package from your Satellite server or the RHEL 9 installation media first, then run the installer. Nothing else is downloaded.

## What is where

| Path | What |
|---|---|
| `/opt/azure-atlas` | The program and this guide |
| `/etc/azure-atlas/azure-atlas.env` | Settings |
| `/etc/azure-atlas/tls` | Certificate and key, readable only by root and the service |
| `/etc/systemd/system/azure-atlas.service` | The service |

The service runs as the user `azure-atlas`, which has no login. It cannot write to the server's files, and logs only starting and
stopping problems: never requests, tokens or app settings.
