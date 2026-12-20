#!/usr/bin/env bash
set -euo pipefail
[ ! -d '/agent/repos/skills' ] || cd '/agent/repos/skills' || exit $?
mise trust --yes
mise install
mise exec -- npm ci
