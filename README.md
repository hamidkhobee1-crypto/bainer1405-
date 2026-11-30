# Quant Oracle — Bainer1405 (نسخهٔ 4.0.0)

پلتفرم تحلیل کمی، ارزیابی آماری، اعتبارسنجی پیش‌بینی و مدیریت ریسک برای سیگنال‌های
کوتاه‌مدت (کندل ۵/۱۵ دقیقه‌ای) در بازارهای کریپتو و EURUSD — React + TypeScript + Vite + Cloudflare Workers + Turso.

##Quant Oracle 4.0.0 — معماری مهندسی کمی

- **موتور تصمیم ۱۲مرحله‌ای** (`src/engine/decision.ts`): کیفیت داده → رژیم بازار → تحلیل‌ها → MTF → نقدینگی → ریسک → امتیاز → تصمیم؛ خروجی STRONG_CALL/CALL/WAIT/PUT/STRONG_PUT/BLOCKED با دفترچهٔ کامل مراحل.
- **موتورهای آماری**: کالیبراسیون احتمال (Platt/Isotonic + Brier/ECE) · Walk-Forward با purge/embargo · مونت‌کارلو بلوکی · سود خالص و سربه‌سیر · Strategy Lab (Champion/Challenger) · پایش رانش.
- **یکپارچگی داده**: گیت کیفیت داده، ممنوعیت synthetic در خط رسمی، تسویهٔ EURUSD فقط با منبع FX (هرگز Binance)، گارد ضد دست‌کاری سرور.
- **شفافیت**: همهٔ نرخ‌های برد با تعداد نمونه و بازهٔ اطمینان ۹۵٪ ولسون؛ احتمال کالیبره/غیرکالیبره صریحاً برچسب می‌خورد.
- مستندات: `docs/CHANGELOG-4.0.0.md` · `docs/TEST-REPORT-4.0.0.md` · `docs/COMPARISON-3.0.1-vs-4.0.0.md` · `docs/DEPLOY-CLOUDFLARE.md` · `docs/ISSUES-3.0.1.md`.

راه‌اندازی: `npm ci` → `npm run lint && npm test && npm run build` → استقرار طبق `docs/DEPLOY-CLOUDFLARE.md`.

---

# نسخه‌های قبلی

## Quant Oracle 3.0.0

اپلیکیشن سیگنال کوانت معاملات کوتاه‌مدت (کندل ۵ دقیقه‌ای) برای بازارهای کریپتو و EURUSD،
با موتور چندلایه تحلیل تکنیکال، استریم زندهٔ بایننس و تسویهٔ دقیق سیگنال‌ها.

> **فارسی — خلاصهٔ اصلاح دقت (این نسخه):** خطای اعداد «ورود / تسویه» در بخش تاریخچه و داوری
> روند صعودی/نزولی ریشه‌یابی و رفع شد. پنج عیب اصلی:
> ۱. تسویه با کندلِ تا ۵ دقیقه دورتر از کندل هدف (fallback «نزدیک‌ترین» معیوب)؛
> ۲. تسویه با کندلِ در حال تشکیل یا «قیمت لحظه‌ای» به‌جای close کندل هدف؛
> ۳. داوری صعودی/نزولی روی اعداد رُند‌نشده که با اعداد نمایش‌داده‌شده تناقض داشت؛
> ۴. تسویه با دادهٔ ساختگی (synthetic) یا منابع با مبنا متفاوت؛
> ۵. بازنویسی بی‌سروصدای عدد ورود.
> اکنون: تسویه فقط با کندل دقیق هدفِ بسته‌شده؛ داوری روی همان اعداد نمایش‌داده‌شده؛
> مساوی = «برابر (TIE)»؛ دادهٔ ساختگی هرگز تسویه نمی‌کند؛ تسویهٔ تقریبی نادر و همیشه با برچسب «≈».
> شواهد اجرا: ۲۳ تست PASS (سناریوهای قبل/بعد + بررسی زندهٔ بایننس) — `scripts/test_settlement.ts`.

---

## English — Accuracy and settlement foundation (legacy v1.1.0)

The wrong «ورود / تسویه» (entry / settlement) numbers in the history table and the
upward/downward trend verdict were root-caused and fixed. Five main defects:

| # | Defect (before) | Fix (after) |
|---|---|---|
| 1 | Settlement could use a candle up to ±5 min away from the target candle (`candles.find` first-match fallback) | Settlement only with the exact target candle; closest-candle fallback only after 10 min, always labeled «تسویه تقریبی» (≈) |
| 2 | Settlement with the still-forming candle or the live ticker price (manual settle mid-candle) | Hard guard: never settle before `candleCloseTime`; manual settle requires a proven-closed exact candle |
| 3 | WIN/LOSS judged on unrounded floats while the table shows rounded numbers (contradiction); ties always recorded as LOSS | Verdict computed on display-quantized prices (`decimals`); ties become a new «برابر (TIE)» status, excluded from win-rate |
| 4 | Settlement from synthetic random-walk data or mismatched sources (CryptoCompare aggregate) | Synthetic data never settles (stays PENDING); settle quality per source: binance = exact, EURUSD via binance = approximate, labeled in UI |
| 5 | Entry price silently rewritten at settlement | Final entry locked to target-candle open (broker-consistent) + original issuance quote kept for audit (`entryQuote`, shown in tooltip) |

**Evidence:** 23 PASS / 0 FAIL — before/after numeric scenarios + live Binance candle match
(`scripts/test_settlement.ts`). Typecheck and production build pass.

## نسخه 3.0.0 — اصلاحات مهم

- استریم زندهٔ مستقل کندل‌های ۵ و ۱۵ دقیقه‌ای؛ هر کندل با کلید دارایی + تایم‌فریم + زمان نگهداری می‌شود.
- موتور تسویه طول تایم‌فریم را می‌گیرد و برای ۱۵ دقیقه از مرز ۵ دقیقه‌ای استفاده نمی‌کند.
- خوراک‌های synthetic فقط برای نمایش/تحلیل غیررسمی باقی می‌مانند و اجازهٔ ساخت سیگنال رسمی یا تسویه ندارند.
- درخواست‌های تاریخچه به تفکیک دارایی و تایم‌فریم واکشی می‌شوند؛ کش ۵m برای تسویه ۱۵m مصرف نمی‌شود.
- ثبت سروری تاریخچه از جایگزینی رکورد موجود جلوگیری می‌کند (`INSERT OR IGNORE`).
- پاک‌سازی تاریخچهٔ مشترک فقط با secret سروری `SIGNALS_ADMIN_TOKEN` امکان‌پذیر است. این مقدار را فقط با `wrangler secret put SIGNALS_ADMIN_TOKEN` تنظیم کنید و هرگز در کد کلاینت قرار ندهید.
- مجموعه تست با `npm test` اجرا می‌شود.

**نکته امنیتی:** POST تاریخچه همچنان برای همگام‌سازی کلاینت در دسترس است؛ اعتبارسنجی ورودی و درج غیرقابل‌جایگزینی اضافه شده، اما برای محیط عمومی پرترافیک، احراز هویت کاربر/سرویس و محدودسازی نرخ در لایه Cloudflare نیز توصیه می‌شود.

## Run

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # dist/ (production SPA)
npm test           # regression suite
```

## Deploy — GitHub + Cloudflare + Turso

See `deploy/README-FA.md` (Persian) for the full guide:

- **GitHub Actions** (`.github/workflows/deploy.yml`): typecheck → build → `wrangler deploy` (needs `CLOUDFLARE_API_TOKEN` secret).
- **Cloudflare Workers**: `wrangler.jsonc` serves the SPA from `dist/` and routes `/api/*` to `deploy/worker.ts` — no secrets required.
- **Turso (optional)**: `deploy/turso/schema.sql` + server-only secrets (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` via `wrangler secret put`). Never commit tokens.

## Accuracy rules (settlement engine — `src/engine/settlement.ts`)

1. Settle only against the exact target candle, proven closed (newer candle exists or close time + 3.5 s passed).
2. Judge the trend on the same numbers displayed in the table (quantized to asset `decimals`).
3. Equal entry/close ⇒ TIE (refund-like), never a fabricated LOSS.
4. Synthetic data never produces settlement numbers.
5. Approximate settlement: only after 10 minutes, closest-in-time candle, always labeled «≈».
