/**
 * GoldenLogo — لوگوی «اوراکل کوانت» (v2.6.0 — بازطراحی بر اساس بازخورد کاربر)
 *
 * سه الزام کاربر: «مخفی» + «نسبت طلایی» + «مربوط به موضوع سایت»
 *
 *   ▸ موضوع سایت: سه کندل صعودی واقعی (بدنه + فیتیله) — زبانِ نمودار معاملات
 *   ▸ نسبت طلایی «مخفی»: هیچ عدد، شبکه یا اسپیرال نمایانی وجود ندارد؛
 *       - نسبت قاب 55:34 = φ (هر دو عدد فیبوناچی)
 *       - ارتفاع بدنه‌ها 8 / 13 / 21 (فیبوناچی)
 *       - مرکز کندل‌ها روی x = 8 / 21 / 34 (فیبوناچی)
 *       - قوس «مسیر پیش‌بینی» با شعاع 21 (فیبوناچی) از نوک کندل اول
 *         تا نقطهٔ چشم اوراکل روی نوک کندل سوم
 *   ▸ مخفی: بدون قاب و نشان گرید؛ فقط یک مارک کوچک و کم‌حجم در مقیاس هدر
 */
export function GoldenLogo({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 55 34"
      className={className}
      role="img"
      aria-label="لوگوی اوراکل کوانت — کندل‌های صعودی با هندسهٔ پنهان نسبت طلایی"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id="phiCandle" x1="0" y1="34" x2="55" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#059669" />
          <stop offset="1" stopColor="#34d399" />
        </linearGradient>
      </defs>

      {/* قوس مسیر پیش‌بینی — شعاع ۲۱ (فیبوناچی)، از نوک کندل اول تا چشم اوراکل؛ خیلی کم‌رنگ */}
      <path
        d="M 8 21 A 21 21 0 0 0 34 8"
        stroke="#34d399"
        strokeOpacity="0.35"
        strokeWidth="1.2"
        strokeDasharray="2.5 2.5"
        strokeLinecap="round"
      />

      {/* کندل ۱ — بدنهٔ ۸ (فیبوناچی)، مرکز x=8 */}
      <line x1="8" y1="21" x2="8" y2="32.5" stroke="url(#phiCandle)" strokeWidth="1.8" strokeLinecap="round" />
      <rect x="6.5" y="23" width="3" height="8" rx="1" fill="url(#phiCandle)" />

      {/* کندل ۲ — بدنهٔ ۱۳ (فیبوناچی)، مرکز x=21 */}
      <line x1="21" y1="13" x2="21" y2="32.5" stroke="url(#phiCandle)" strokeWidth="1.8" strokeLinecap="round" />
      <rect x="19.5" y="18" width="3" height="13" rx="1" fill="url(#phiCandle)" />

      {/* کندل ۳ — بدنهٔ ۲۱ (فیبوناچی)، مرکز x=34 */}
      <line x1="34" y1="10" x2="34" y2="32.5" stroke="url(#phiCandle)" strokeWidth="1.8" strokeLinecap="round" />
      <rect x="32.5" y="10" width="3" height="21" rx="1" fill="url(#phiCandle)" />

      {/* چشم اوراکل — نقطهٔ پیش‌بینی روی نوک کندل بعدی */}
      <circle cx="34" cy="8" r="4.6" fill="#fbbf24" fillOpacity="0.28" />
      <circle cx="34" cy="8" r="2.4" fill="#fbbf24" />
    </svg>
  );
}
