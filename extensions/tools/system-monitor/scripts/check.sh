#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
nsh check ui
nsh test ui
