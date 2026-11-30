# گزارش تست نسخهٔ 4.0.0 — Quant Oracle 4

تاریخ اجرا: 2026-12-01 · محیط: Node v24.22.3 · TypeScript 7.0.2 (`tsc --noEmit` = سبز) · Vite production build = موفق (630KB → gzip 196KB)

## نتیجهٔ کلی: ۴۲۰ PASS / 0 FAIL در ۲۰ مجموعه تست

| # | مجموعه | فایل | تعداد | پوشش |
|---|---|---|---|---|
| 1 | تسویه | scripts/test_settlement.ts | 32 | داوری رُند نمایش‌سازگار، TIE، ترمیم رکوردهای قدیمی |
| 2 | تسویه تایم‌فریم‌محور | scripts/test_settlement_timeframes.ts | 8 | جداسازی 5m/15m در تسویه |
| 3 | TF-15 | scripts/test_tf15.ts | 17 | جداسازی کامل 15m |
| 4 | Walk-Forward (رجیسی) | scripts/test_walkforward.ts | 4 | سازگاری API قدیمی |
| 5 | **Walk-Forward v4** | scripts/test_walkforward_v4.ts | 5 | **اثبات عدم نشت آینده با داده‌محور + purge/embargo + warmup 220 + متریک‌های §9** |
| 6 | مدار دقت | scripts/test_accuracy_circuit.ts | 19 | کالیبراسیون اطمینان به برد واقعی |
| 7 | گیت‌ها | scripts/test_gate.ts | 77 | زنجیرهٔ کامل گیت‌ها + اسموک 16 گیت روی 60 دارایی |
| 8 | دارایی‌ها | scripts/test_assets.ts | 15 | 60 دارایی + سازگاری proxy |
| 9 | تایمرها | scripts/test_timers.ts | 31 | تریگر رسمی/بازاسکن/پنجرهٔ امن |
| 10 | همگام‌سازی تاریخچه | scripts/test_history_sync.ts | 9 | upsert/پاک‌سازی/merge |
| 11 | **اندیکاتورها** | scripts/test_indicators.ts | 20 | **مقادیر مرجع EMA/RSI/ATR/ADX/MACD/Bollinger** |
| 12 | **کیفیت داده** | scripts/test_data_quality.ts | 23 | **synthetic/گپ/تکراری/کهنه/پرت/OHLC + گیت رسمی** |
| 13 | **رژیم بازار** | scripts/test_regime.ts | 16 | **برچسب‌گذاری قطعی رژیم + ساختار/پیوت/FVG** |
| 14 | **مولتی‌تایم‌فریم** | scripts/test_mtf.ts | 17 | **حذف کندل باز، تعارض سخت، وزن‌گذاری استراتژی** |
| 15 | **موتور تصمیم** | scripts/test_decision.ts | 24 | **12 مرحله + BLOCKED مصنوعی + WAIT→WAIT + قطعیت** |
| 16 | **کالیبراسیون** | scripts/test_calibration.ts | 19 | **Platt/Isotonic + بهبود Brier + بدون نشت + PAVA یکنوا** |
| 17 | **سود خالص + مونت‌کارلو** | scripts/test_net_performance.ts | 26 | **سربه‌سیر 52.63٪ + هزینه‌ها + قطعیت seed + صدک‌ها** |
| 18 | **تسویه FX** | scripts/test_settlement_fx.ts | 22 | **ممنوعیت Binance برای EURUSD + ممیزی تغییر وضعیت** |
| 19 | **امنیت Worker** | scripts/test_security_worker.ts | 13 | **گارد ضد دست‌کاری + allowlist مبدأ + rate limit** |
| 20 | اخبار | scripts/test_news.ts | 23 | تقویم اقتصادی |

## آزمایش‌های انجام‌نشده (اعلام صادقانه §22)

- **Historical Replay زندهٔ EURUSD با منبع FX واقعی**: کلید TWELVEDATA در این محیط در دسترس نیست؛ تست سیاست FX با فیکسچر و گارد تسویه انجام شد، ولی واکشی زندهٔ TwelveData فقط پس از ثبت secret در استقرار قابل تست است.
- **UI Tests اتوماتیک (Playwright)**: در این محیط اجرا نشد؛ به‌جای آن Build production + تایپ‌چک کامل + شواهد زندهٔ مرورگر پس از استقرار انجام می‌شود (تصویر پیوست گزارش نهایی).
- **Load/Performance Test کاربری سنگین**: فقط سنجه‌های ساختی (زمان build، حجم bundle، زمان پاسخ /api/diagnostics) اندازه‌گیری شد.

## شواهد ساخت

- `npm run lint` (tsc --noEmit): سبز — ایراد TS تاریخچهٔ v3.0.0 در historyApi.ts رفع شد.
- `npx vite build`: موفق — dist/index.html + assets (630KB JS، gzip 196KB، CSS 48KB).
- `npm test`: خروج 0 — همهٔ ۲۰ مجموعه.
- Replay تاریخی واقعی (بدون نشت): ۸ سری × ۶٬۲۴۰ کندل هدف — نتایج در docs/baseline-v3.0.1-replay.json، docs/baseline-v3.0.1-production-replay.json و docs/v4.0.0-replay.json.
