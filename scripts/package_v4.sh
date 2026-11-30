#!/usr/bin/env bash
# package_v4.sh — بستهٔ نهایی Bainer1405-Quant-Oracle-v4.0.0.zip با قرارداد ممیزی
# (خروج در download/ + sha256 + checksums.txt + release-info.json + بررسی سلامت و فهرست فایل‌ها)
set -euo pipefail

ROOT="/home/z/my-project/quant-oracle-v4"
OUT="/home/z/my-project/download"
VER="4.0.0"
DATE="2026-12-01"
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
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude '!.env.example' \
  --exclude '.dev.vars' \
  --exclude '*.log' \
  --exclude '.DS_Store' \
  "$ROOT/" "$STAGE/Quant-Oracle-v${VER}/"
# .env.example باید داخل بسته بماند (نمونهٔ تنظیمات)
cp -f "$ROOT/.env.example" "$STAGE/Quant-Oracle-v${VER}/.env.example" 2>/dev/null || true

# ۲) گشت‌وگذار محرمانه‌ها — هر الگوی توکن/کلید واقعی یعنی شکست
if rg -l "ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,}" "$STAGE/Quant-Oracle-v${VER}" > /tmp/qo4_secret_hits.txt 2>/dev/null; then
  echo "SECRETS FOUND:"; cat /tmp/qo4_secret_hits.txt; exit 1
fi
if rg -l "CLOUDFLARE_API_TOKEN\s*=\s*['\"][A-Za-z0-9_-]{20,}" "$STAGE/Quant-Oracle-v${VER}" > /dev/null 2>&1; then
  echo "CF TOKEN FOUND IN FILES"; exit 1
fi
echo "SECRET-SCAN: CLEAN"

# ۳) مُهر نسخه‌ها باید هم‌خوان باشند
grep -q "APP_VERSION = '${VER}'" "$STAGE/Quant-Oracle-v${VER}/src/version.ts"
grep -q '"name": "bainri-apshn-koi-2"' "$STAGE/Quant-Oracle-v${VER}/wrangler.jsonc"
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
  "notes": "v4.0.0: 12-stage decision engine, data quality gate, market regime, MTF confirmation, probability calibration (Platt/Isotonic + Brier/ECE), purged walk-forward, Monte Carlo, net performance, strategy lab, monitoring, FX-only EURUSD settlement, tamper guard, rate limiting, audit log, 420 tests.",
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
