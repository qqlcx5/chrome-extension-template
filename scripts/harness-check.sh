#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "==> [harness] 1/2 全量工程门禁 (pnpm check:all)"
pnpm check:all

echo "==> [harness] 2/2 UI 设计系统清单新鲜度与棘轮体检 (pnpm ui doctor)"
pnpm ui doctor

echo "==> [harness] 全部通过"
