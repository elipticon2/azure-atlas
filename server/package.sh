#!/bin/sh
# Makes dist/azure-atlas-<version>-rhel9.tar.gz, which holds all that install.sh needs.
set -eu
cd "$(dirname "$0")/.."

name="azure-atlas-$(node -p 'require("./package.json").version')-rhel9"
rm -rf dist/azure-atlas "dist/$name" "dist/$name.tar.gz"
npx tsc --noEmit
npx vite build --config server/vite.config.ts --logLevel warn
npx vite build --config server/vite.config.ts --logLevel warn --ssr server/index.ts
cp server/rhel9/* dist/azure-atlas/
chmod 755 dist/azure-atlas/*.sh
mv dist/azure-atlas "dist/$name"
# Keeps macOS from adding its own files and attributes, which RHEL would warn about.
COPYFILE_DISABLE=1 tar --no-xattrs -C dist -czf "dist/$name.tar.gz" "$name"
rm -rf "dist/$name"
echo "dist/$name.tar.gz"
