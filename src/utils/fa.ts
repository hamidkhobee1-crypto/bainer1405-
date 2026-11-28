/**
 * تبدیل اعداد لاتین به ارقام فارسی — v2.5.0
 * درخواست کاربر: «چرا متن فارسی ولی اعداد انگلیسی است؟»
 * همهٔ اعداد رابط کاربری با این توابع فارسی می‌شوند؛
 * محاسبات موتور دست‌نخورده باقی می‌مانند (فقط لایهٔ نمایش).
 */
const FA_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'] as const;

/** هر رقم لاتین در رشته → رقم فارسی (بدون تغییر جداکننده‌ها) */
export function faDigits(input: string | number): string {
  return String(input).replace(/[0-9]/g, (d) => FA_DIGITS[Number(d)]);
}

/** قیمت با تعداد رقم اعشار ثابت → ارقام فارسی */
export function faPrice(value: number, decimals: number): string {
  return faDigits(
    value.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })
  );
}

/** درصد با ارقام فارسی — «۷۱.۴٪» */
export function faPercent(value: number, decimals = 1): string {
  return faDigits(value.toFixed(decimals)) + '٪';
}

/** زمان hh:mm (یا hh:mm:ss) با ارقام فارسی */
export function faClock(ms: number, withSeconds = false): string {
  const s = new Date(ms).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' } : {}),
  });
  return faDigits(s);
}
