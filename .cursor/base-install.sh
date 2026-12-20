#!/usr/bin/env bash
set -euo pipefail
cd /tmp
MISE_VERSION=2026.12.14
ARCHIVE="mise-v${MISE_VERSION}-linux-x64.tar.xz"
URL="https://github.com/jdx/mise/releases/download/v${MISE_VERSION}/${ARCHIVE}"
curl -fsSL "$URL" -o "$ARCHIVE"
echo "36c2132109d8edefa142736e6d1cce12b7dcf590c46bbe48c9a8e5da890de598  ${ARCHIVE}" | sha256sum -c
tar -xJf "$ARCHIVE"
sudo install -m 755 mise/bin/mise /usr/local/bin/mise
mise --version
