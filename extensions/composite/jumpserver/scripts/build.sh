#!/usr/bin/env bash
# 产出 ui/dist/bundle.js（本地与发布包使用，构建产物不入库）。
set -euo pipefail
cd "$(dirname "$0")/../ui"
nsh build . --out dist
