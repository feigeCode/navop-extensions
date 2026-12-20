#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../ui"
nsh build App.tsx --out dist
