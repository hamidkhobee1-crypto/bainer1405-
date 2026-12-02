#!/usr/bin/env bash
# package_v401.sh — بستهٔ نهایی Bainer1405-Quant-Oracle-v4.0.1.zip با قرارداد ممیزی 4.0.0
# منبع: src-bainer1405 (مخزن git، درخت تست‌شدهٔ پچ backtest) — بدون node_modules/dist/محرمانه‌ها
set -euo pipefail

ROOT="/home/z/my-project/src-bainer1405"
OUT="/home/z/my-project/download"
VER="4.0.1"
DATE="2026-12-02"
NAME="Bainer1405-Quant-Oracle-v${VER}.zip"
STAGE="/tmp/qo4_pkg_${VER}"

rm -rf "$STAGE" && mkdir -p "$STAGE/Quant-Oracle-v${VER}"
mkdir -p "$OUT"

# ۱) کپی منبع بدون وابستگی‌ها/خروجی‌ها/محرمانه‌ها
cd "$ROOT"
rsync -a --delete \
  --exclude 'node_modules' \
  --exclude 'dist' \
  --exclude '.git' \
  --exclude '.wrangler' \
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude '!.env.example' \
  --exclude '.dev.vars' \
  --exclude '*.log' \
  --exclude '.DS_Store' \
  --exclude 'tests/fixtures/replay_*.json' \
  "$ROOT/" "$STAGE/Quant-Oracle-v${VER}/"
cp -f "$ROOT/.env.example" "$STAGE/Quant-Oracle-v${VER}/.env.example" 2>/dev/null || true

# ۲) گشت محرمانه‌ها — هر الگوی توکن/کلید واقعی یعنی شکست
if rg -l "ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,}" "$STAGE/Quant-Oracle-v${VER}" > /tmp/qo401_secret_hits.txt 2>/dev/null; then
  echo "SECRETS FOUND:"; cat /tmp/qo401_secret_hits.txt; exit 1
fi
if rg -l "CLOUDFLARE_API_TOKEN\s*=\s*['\"][A-Za-z0-9_-]{20,}" "$STAGE/Quant-Oracle-v${VER}" > /dev/null 2>&1; then
  echo "CF TOKEN FOUND IN FILES"; exit 1
fi
echo "SECRET-SCAN: CLEAN"

# ۳) مُهر نسخه‌ها باید هم‌خوان باشند
grep -q "APP_VERSION = '${VER}'" "$STAGE/Quant-Oracle-v${VER}/src/version.ts"
grep -q '"name": "bainri-apshn-koi-2"' "$STAGE/Quant-Oracle-v${VER}/wrangler.jsonc"
grep -q "\"version\": \"${VER}\"" "$STAGE/Quant-Oracle-v${VER}/package.json"
echo "VERSION-STAMP: OK"

# ۴) checksums + release-info
cd "$STAGE/Quant-Oracle-v${VER}"
find . -type f ! -name 'checksums.txt' ! -name 'release-info.json' -print0 | sort -z | xargs -0 sha256sum > checksums.txt
FILES=$(wc -l < checksums.txt)
cat > release-info.json << JSON
{
  "app": "bainri-apshn-koi-2",
  "name": "Bainer1405 Quant Oracle",
  "version": "${VER}",
  "built": "${DATE}",
  "main_url": "https://bainri-apshn-koi-2.hamid-khobee1.workers.dev",
  "files": ${FILES},
  "notes": "v4.0.1: backtest wiring fix — POST /api/backtest now fetches up to 1000 candles (Binance/Bybit cap 1000, OKX 300, TwelveData 5000) instead of 220, so walk-forward warmup(220)+lookback leaves real evaluation windows; live path unchanged at 220. Verified live: BTCUSDT 5m single-pass → 24 trades 50%. Plus 420-test suite green, tsc clean.",
  "sha256_zip": "see adjacent Bainer1405-Quant-Oracle-v${VER}.zip.sha256"
}
JSON

# ۵) ZIP نهایی
cd "$STAGE"
rm -f "$OUT/$NAME"
zip -qr "$OUT/$NAME" "Quant-Oracle-v${VER}"
sha256sum "$OUT/$NAME" > "$OUT/$NAME.sha256"

# ۶) صحت‌سنجی بسته
unzip -tqq "$OUT/$NAME" > /dev/null && echo "ZIP-INTEGRITY: OK"
UNZIP_COUNT=$(zipinfo -1 "$OUT/$NAME" | grep -v '/$' | wc -l)
SRC_COUNT=$(find "$STAGE/Quant-Oracle-v${VER}" -type f | wc -l)
echo "FILES zip=$UNZIP_COUNT src=$SRC_COUNT"
[ "$UNZIP_COUNT" = "$SRC_COUNT" ] || { echo "FILE COUNT MISMATCH"; exit 1; }

echo "SHA256:"; cat "$OUT/$NAME.sha256"
echo "PACKAGE DONE → $OUT/$NAME"
