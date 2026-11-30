# راهنمای استقرار Cloudflare + Turso — Quant Oracle 4.0.0

## پیش‌نیازها

- Node.js ≥ 20، npm ≥ 10
- حساب Cloudflare با Worker موجود به نام **`bainri-apshn-koi-2`** (آدرس اصلی ثابت: `https://bainri-apshn-koi-2.hamid-khobee1.workers.dev` — ساخت worker جدید ممنوع؛ فقط upgrade)
- دیتابیس Turso موجود (سازگار با schema.sql + migrations 001-003)
- `wrangler` (به‌صورت npx)

## مرحلهٔ ۰ — نصب و اعتبارسنجی

```bash
npm ci
npm run lint        # tsc --noEmit → باید سبز باشد
npm test            # ۲۰ مجموعه / ۴۲۰ تست → exit 0
npm run build       # vite build → dist/
```

## مرحلهٔ ۱ — Secrets (فقط سمت Cloudflare؛ هرگز در کد/گیت/ZIP)

```bash
# اجباری برای عملیات مدیریتی (پاک‌سازی تاریخچه، بک‌تست، کالیبراسیون، مهاجرت):
npx wrangler secret put SIGNALS_ADMIN_TOKEN

# اختیاری — فعال‌سازی سیگنال رسمی EURUSD با منبع FX معتبر:
npx wrangler secret put TWELVEDATA_API_KEY

# اجباری برای تاریخچهٔ ابری (اگر قبلاً ست نشده):
npx wrangler secret put TURSO_DATABASE_URL
npx wrangler secret put TURSO_AUTH_TOKEN
```

سیاست: هیچ secret/token/key در کد سمت کلاینت یا در مخزن قرار نمی‌گیرد؛ `.env.example` فقط نام متغیرها را دارد.

## مرحلهٔ ۲ — مهاجرت دیتابیس (یک‌بار)

گزینهٔ A (CLI):

```bash
turso db shell <db-name> < deploy/turso/migrations/004_quant_oracle_v4.sql
```

گزینهٔ B (پس از استقرار، از API مدیریتی):

```bash
curl -X POST https://bainri-apshn-koi-2.hamid-khobee1.workers.dev/api/schema \
  -H "X-Admin-Token: $SIGNALS_ADMIN_TOKEN"
# پاسخ: {"available":true,"applied":[...],"skipped":[...]} — اجرای تکراری امن است (idempotent)
```

مهاجرت 004 شامل: ۹ ستون ممیزی روی `signal_records` + ۹ جدول جدید (`signal_evaluations`, `candle_data`, `market_snapshots`, `strategy_versions`, `backtest_runs`, `calibration_models`, `performance_metrics`, `data_quality_events`, `system_audit_logs`) + VIEW `signals`.

## مرحلهٔ ۳ — استقرار

```bash
npx wrangler deploy
curl https://bainri-apshn-koi-2.hamid-khobee1.workers.dev/api/health
# انتظار: {"ok":true,"service":"quant-oracle","version":"4.0.0","db":true,...}
```

## مرحلهٔ ۴ — پس از استقرار (توصیه‌شده)

```bash
# آموزش اولیهٔ کالیبراسیون (بعد از ≥۴۰ نتیجهٔ تسویه‌شدهٔ واقعی):
curl -X POST .../api/calibration -H "X-Admin-Token: $SIGNALS_ADMIN_TOKEN"

# پایش:
curl .../api/monitoring
curl .../api/diagnostics
```

## بازگردانی (Rollback)

- کد: `npx wrangler rollback` (نسخهٔ قبلی Worker) یا deploy از tag قبلی (v2.15.0).
- مدل کالیبراسیون: جدول `calibration_models` append-only است؛ مدل قبلی در ردیف‌های قبل باقی است.
- استراتژی: رجیستری append-only + وتوها به‌صورت پیش‌فرض observation — هیچ تغییر خودکاری روی استراتژی زنده انجام نمی‌شود.

## نکته‌های عملیاتی

- EURUSD بدون `TWELVEDATA_API_KEY`: سیگنال رسمی EURUSD متوقف (صادقانه)؛ بقیهٔ ۵۹ دارایی تحت‌تأثیر نیستند.
- Rate limit: POST /api/signals ≤ 30/min per-IP، DELETE ≤ 3/min، backtest ≤ 6/min، calibration ≤ 3/min، schema ≤ 2/min (per isolate).
- گارد تسویه: رکوردی که ادعای WIN/LOSS آن با داوری سرور ناسازگار باشد → 409-رفتار: رکورد رد و در audit ثبت می‌شود؛ بقیهٔ batch ذخیره می‌شوند.
