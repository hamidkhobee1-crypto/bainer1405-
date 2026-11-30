# CHANGELOG — Bainer1405 / Quant Oracle 4.0.0 (2026-12-01)

ارتفاع از 3.0.0/3.0.1 — تمرکز: یکپارچگی داده، توضیح‌پذیری تصمیم، کالیبراسیون احتمال، اعتبارسنجی آماری، امنیت API و ابزار بهبود مستمر. **هیچ قابلیت قبلی حذف نشده** (الزام §19-10).

## موتورهای جدید (همه با تست واحد)

- `src/engine/indicators.ts` — کتابخانهٔ استاندارد اندیکاتور (Wilder RSI/ATR/ADX، EMA با بذر SMA، MACD، StochRSI، Bollinger+صدک عرض، HV، ROC، Sharpe/Sortino/MaxDD). رفع ایراد ADX تک‌پنجره‌ای filters.ts (تغییر filters.ts انجام نشد — نسخهٔ استاندارد جدا است).
- `src/engine/dataQuality.ts` — موتور کیفیت داده §8: گپ/تکراری/کهنه/پرت/OHLC/monotonic/synthetic → گزارش + گیت رسمی (UNUSABLE → BLOCKED).
- `src/engine/regime.ts` — تشخیص رژیم بازار §4.2 با قواعد قطعی (STRONG/WEAK Bull/Bear، RANGE، HIGH/LOW_VOL، BREAKOUT، REVERSAL، UNSTABLE) + استراتژی‌های مجاز هر رژیم.
- `src/engine/structure.ts` — ساختار و نقدینگی §4.5: پیوت فراکتالی، HH/HL/LH/LL، BOS، CHoCH، Liquidity Sweep/Stop Hunt، FVG، Equal Highs/Lows، S/R با شمارش برخورد — نقش فقط تأیید/رد.
- `src/engine/mtf.ts` — تأیید مولتی‌تایم‌فریمی §5: تحلیل مستقل هر TF فقط با کندل بسته‌شدهٔ خودش، وزن‌گذاری به تفکیک نوع استراتژی، تعارض سخت، گزارش فارسی رأی‌ها.
- `src/engine/decision.ts` — موتور تصمیم §6: خط لولهٔ ۱۲مرحله‌ای با دفترچهٔ کامل (verdict/وزن/یادداشت)، خروجی STRONG_CALL/CALL/WAIT/PUT/STRONG_PUT/BLOCKED، وزن‌های نسخه‌بندی‌شده (`weights-v4.0.0`)، وتوهای ساختاری در **حالت مشاهده** (قهرمان بدون تأیید OOS تغییر نمی‌کند).
- `src/engine/calibration.ts` — کالیبراسیون احتمال §7: Platt Scaling (گرادیان قطعی)، Isotonic (PAVA)، Identity با برچسب؛ Brier/LogLoss/ECE/Reliability bins؛ split زمانی بدون نشت؛ برش دارایی/TF/رژیم/استراتژی؛ عدم‌اطمینان ولسون.
- `src/engine/netPerformance.ts` — سود خالص §11: مدل پرداخت ثابت، `Break-even WR = 1/(1+payout)`، هزینه‌ها (کارمزد/اسپرد/سرکشی)، سود ناخالص/خالص جدا، MaxDD.
- `src/engine/monteCarlo.ts` — شبیه‌سازی §10: بوت‌استرپ ساده/بلوکی (√n)، صدک‌های افت سرمایه، احتمال رشتهٔ باخت، حساسیت به برد/payout، PRNG قطعی.
- `src/engine/strategyLab.ts` — هوش استراتژی §12: رجیستری نسخه‌ها، Champion/Challenger فقط با برتری OOS (ولسون)، تشخیص رانش (z)، بدون تغییر خودکار.
- `src/engine/monitoring.ts` — پایش §13: برد پنجرهٔ اخیر با CI، باخت متوالی، رانش، هشدار severityدار — فقط هشدار، بدون اقدام خودکار.
- `src/engine/walkforward.ts` — بازنویسی §9: warmup 220 (رفع warmup=70 ناکافی)، تسویهٔ هم‌سو با تولید (ورود=open هدف)، متریک‌های کامل، تفکیک رژیم، حالت rolling/expanding با purge و embargo، سیاست TIE شفاف.
- `src/engine/stats.ts` — ولسون/میانگین/انحراف/صدک مشترک.

## Worker و API

- `/api/klines/EURUSD` → منبع FX معتبر (TwelveData با secret)؛ بدون کلید → 503 صادقانه. **دادهٔ Binance برای EURUSD حذف شد** (رفع نقض §8).
- `POST /api/calibration` (مدیریتی) — آموزش از رکوردهای تسویه‌شدهٔ واقعی + ذخیره در `calibration_models`؛ `GET` — مدل فعال.
- `POST /api/backtest` (مدیریتی) — Walk-Forward سروری با purge/embargo؛ `GET /api/monitoring` — پایش زنده؛ `GET /api/diagnostics` — سلامت منابع/FX/مهاجرت؛ `POST /api/schema` (مدیریتی) — اجرای migration 004.
- امنیت §16: allowlist مبدأ برای متدهای تغییردهنده، rate limit per-IP، گارد ضد دست‌کاری (`judgeWireConsistency`: ادعای WIN/LOSS ناسازگار → رد + ممیزی)، audit log در `system_audit_logs`.
- `/api/health` → نسخهٔ مشترک از `src/version.ts` (رفع drift نسخه) + فهرست گیت‌های v4.

## دیتابیس (Turso) — `deploy/turso/migrations/004_quant_oracle_v4.sql`

- ستون‌های ممیزی سیگنال: `entry_source, strategy_version, decision_version, weights_version, model_version, calibrated_probability, market_regime, final_tier, data_quality_score`.
- جداول §15: `signal_evaluations, candle_data, market_snapshots, strategy_versions, backtest_runs, calibration_models, performance_metrics, data_quality_events, system_audit_logs` + VIEW سازگاری `signals`.

## UI (ظاهر فعلی حفظ شد)

- `QuantSuite` — چهار ماژول §14 با سبک موجود: هوش بازار (رژیم/ساختار/MTF/دفترچهٔ مراحل)، کیفیت داده، ریسک و سود خالص (n+CI ولسون + مونت‌کارلو)، آزمایشگاه (نسخه‌ها + کالیبراسیون).
- SignalCard/تاریخچه: فیلدهای v4 (رژیم/ردهٔ نهایی/منبع داده/نسخهٔ استراتژی/احتمال کالیبره) به رکورد افزوده شد (سازگار با رکوردهای قدیمی).
- تسویهٔ کلاینت: گارد منبع مجاز — EURUSD هرگز با Binance تسویه نمی‌شود؛ PENDING صادقانه می‌ماند.

## رفع ایرادهای ممیزی‌شده (docs/ISSUES-3.0.1.md)

- خطای تایپ‌چک historyApi.ts (build breaker) — رفع شد.
- clamp ناسازگار اطمینان [50,92] → نسخهٔ مشترک؛ نسخهٔ health مشترک؛ ADX استاندارد؛ warmup WF؛ سیاست TIE واحد؛ downsampling آماری → پنجرهٔ واقعی.

## انتشار

1. اجرای migration: `turso db shell <db> < deploy/turso/migrations/004_quant_oracle_v4.sql` یا `POST /api/schema` با توکن مدیریتی.
2. secrets: `wrangler secret put SIGNALS_ADMIN_TOKEN` (اجباری برای عملیات مدیریتی) + اختیاری `wrangler secret put TWELVEDATA_API_KEY` (فعال‌سازی EURUSD رسمی).
3. `npm ci && npm run lint && npm test && npm run build && npx wrangler deploy`.
4. جزئیات: `docs/DEPLOY-CLOUDFLARE.md`.
