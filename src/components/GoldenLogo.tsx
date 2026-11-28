/**
 * GoldenLogo — لوگوی «اوراکل کوانت» بر پایهٔ نسبت طلایی (v2.5.0)
 *
 * هندسهٔ دقیق φ = 1.618…:
 *   مستطیل طلایی 89×55 (89/55 = 1.618)
 *   اسپیرال ربع‌دایره‌ای با شعاع‌های 55 → 34 → 21 → 13 → 8 (دنبالهٔ فیبوناچی)
 *   مارکِ مرکزی روی نقطهٔ همگرایی اسپیرال (~63,38)
 *
 * طراحی «مخفی»: هیچ عدد یا شبکهٔ نمایانی وجود ندارد؛ فقط یک مارک پاکیزه که
 * تمام نسبت‌های درونی‌اش φ هستند — در هر مقیاس (favicon تا هدر) حفظ می‌شود.
 */
export function GoldenLogo({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 89 55"
      className={className}
      role="img"
      aria-label="لوگوی اوراکل کوانت — هندسهٔ نسبت طلایی"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id="phiGrad" x1="0" y1="55" x2="89" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#10b981" />
          <stop offset="0.618" stopColor="#34d399" />
          <stop offset="1" stopColor="#fbbf24" />
        </linearGradient>
        <linearGradient id="phiGradSoft" x1="0" y1="0" x2="89" y2="55" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#10b981" stopOpacity="0.55" />
          <stop offset="1" stopColor="#10b981" stopOpacity="0.08" />
        </linearGradient>
      </defs>

      {/* مستطیل طلایی بیرونی — 89:55 */}
      <rect x="0.75" y="0.75" width="87.5" height="53.5" rx="10" stroke="url(#phiGrad)" strokeWidth="1.5" />

      {/* شبکهٔ پنهان مستطیل‌های طلایی تو در تو (خیلی کم‌رنگ — فقط ساختار) */}
      <g stroke="#10b981" strokeOpacity="0.16" strokeWidth="0.8">
        <line x1="55" y1="0.75" x2="55" y2="54.25" />
        <line x1="55.75" y1="34" x2="88.25" y2="34" />
        <line x1="68" y1="34.75" x2="68" y2="54.25" />
        <line x1="55.75" y1="42" x2="67.25" y2="42" />
      </g>

      {/* اسپیرال طلایی — شعاع‌های 55/34/21/13/8 */}
      <path
        d="M 0 55 A 55 55 0 0 1 55 0 A 34 34 0 0 1 89 34 A 21 21 0 0 1 68 55 A 13 13 0 0 1 55 42 A 8 8 0 0 1 63 34"
        stroke="url(#phiGrad)"
        strokeWidth="2.2"
        strokeLinecap="round"
        fill="url(#phiGradSoft)"
        fillOpacity="0.35"
      />

      {/* مارک مرکزی روی نقطهٔ همگرایی φ */}
      <circle cx="63" cy="38" r="3.4" fill="#fbbf24" />
      <circle cx="63" cy="38" r="6.5" stroke="#fbbf24" strokeOpacity="0.35" strokeWidth="1" />
    </svg>
  );
}
