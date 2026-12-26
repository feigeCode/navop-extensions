#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
cargo test --manifest-path Cargo.toml
nsh check ui
bash scripts/test.sh
