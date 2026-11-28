/**
 * OpportunityRadar — رادار فرصت‌های فعال (v2.7.0)
 *
 * درخواست کاربر: «چرا فقط WAIT نمایش می‌دهد؟» + «تعداد ارزها بیشتر تا امکان یافتن سیگنال افزایش یابد»
 *
 * پاسخ داده‌محور (probe_signal_rate.ts): نرخ صدور سیگنال به ازای هر ارز ≈ ۱۲٪ —
 * یعنی در هر اسکنِ ۶۰ دارایی معمولاً چند فرصت CALL/PUT فعال وجود دارد؛ مشکل
 * «دیدن» آنها بود، نه نبودنشان. این رادار همهٔ فرصت‌های فعال آخرین اسکن را
 * مرتب‌شده بر اساس امتیاز فرصت نشان می‌دهد و با یک کلیک به همان دارایی می‌رود.
 *
 * حالت صفر (هیچ فرصتی): صادقانه نزدیک‌ترین WAITها را با عامل غالب نشان می‌دهد
 * (لایهٔ کم / لبهٔ کم / بلوک نوسان / …) — نه یک پیام مبهم.
 */
import { useMemo } from 'react';
import { Radar, TrendingDown, TrendingUp, Clock } from 'lucide-react';
import { ASSETS, ASSET_MAP } from '../constants/assets';
import { scoreQuantOpportunity } from '../engine/quantEngine';
import type { DecisionOutcome } from '../engine/gatekeeper';
import type { AssetId } from '../types/trading';
import { faDigits } from '../utils/fa';
import { describeWaitFactor } from '../utils/waitReason';

interface OpportunityRadarProps {
  predictions: Partial<Record<AssetId, DecisionOutcome>>;
  selectedAssetId: AssetId;
  scanningAll: boolean;
  onSelectAsset: (id: AssetId) => void;
}

const MAX_CHIPS = 6;

export function OpportunityRadar({
  predictions,
  selectedAssetId,
  scanningAll,
  onSelectAsset,
}: OpportunityRadarProps) {
  const { actionable, nearest } = useMemo(() => {
    const entries = Object.values(predictions).filter(Boolean) as DecisionOutcome[];
    const act = entries
      .filter((p) => p.direction === 'CALL' || p.direction === 'PUT')
      .sort((a, b) => scoreQuantOpportunity(b) - scoreQuantOpportunity(a));
    const near = entries
      .filter((p) => p.direction !== 'CALL' && p.direction !== 'PUT')
      .sort((a, b) => {
        // نزدیک‌ترین = بیشترین اطمینان، سپس کمترین شکاف لایه
        const da = a.thresholdInfo ? a.thresholdInfo.minLayersRequired - a.thresholdInfo.alignedLayers : 9;
        const db = b.thresholdInfo ? b.thresholdInfo.minLayersRequired - b.thresholdInfo.alignedLayers : 9;
        return b.confidence - a.confidence || da - db;
      });
    return { actionable: act, nearest: near };
  }, [predictions]);

  const total = ASSETS.length;
  const chips: Array<{ pred: DecisionOutcome; factorShort?: string }> = actionable
    .slice(0, MAX_CHIPS)
    .map((pred) => ({ pred }))
    .concat(
      actionable.length === 0
        ? nearest.slice(0, 3).map((pred) => ({ pred, factorShort: describeWaitFactor(pred).short }))
        : []
    );

  const hiddenCount = actionable.length - Math.min(actionable.length, MAX_CHIPS);

  return (
    <section
      aria-label="رادار فرصت‌های فعال"
      className="flex flex-wrap items-center gap-[9px] rounded-xl border border-[#1E293B] bg-[#0F172A]/60 px-3 py-2"
    >
      {/* سر برچسب */}
      <div className="flex shrink-0 items-center gap-2">
        <Radar className={`h-3.5 w-3.5 ${scanningAll ? 'animate-spin text-emerald-400' : 'text-slate-400'}`} />
        <span className="whitespace-nowrap text-[11px] font-semibold text-slate-200">رادار فرصت‌ها</span>
        <span
          className="whitespace-nowrap rounded-md border border-[#1E293B] bg-[#111827]/80 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-slate-400"
          title="فرصت‌های فعال CALL/PUT از آخرین اسکن — کل بازار"
        >
          {faDigits(actionable.length)}/{faDigits(total)}
        </span>
      </div>

      <div className="h-4 w-px shrink-0 bg-[#1E293B]" aria-hidden="true" />

      {/* چیپ‌ها */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {scanningAll && chips.length === 0 && (
          <span className="text-[11px] text-slate-500">در حال اسکن {faDigits(total)} دارایی…</span>
        )}

        {!scanningAll && chips.length === 0 && (
          <span className="text-[11px] text-slate-500">
            هنوز اسکنی در این سشن ثبت نشده — دکمهٔ «اسکن هوشمند» را بزنید.
          </span>
        )}

        {chips.map(({ pred, factorShort }) => {
          const asset = ASSET_MAP[pred.assetId];
          if (!asset) return null;
          const isCall = pred.direction === 'CALL';
          const isPut = pred.direction === 'PUT';
          const isSelected = pred.assetId === selectedAssetId;

          if (isCall || isPut) {
            return (
              <button
                key={pred.assetId}
                type="button"
                onClick={() => onSelectAsset(pred.assetId)}
                title={`${asset.label} — ${isCall ? 'CALL' : 'PUT'} · اطمینان ${faDigits(pred.confidence)}٪ · پریود ${pred.tf === '15m' ? '۱۵m' : '۵m'} · برای مشاهده کلیک کنید`}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                  isCall
                    ? 'border-emerald-500/45 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                    : 'border-rose-500/45 bg-rose-500/10 text-rose-300 hover:bg-rose-500/15'
                } ${isSelected ? 'ring-1 ring-emerald-400/70' : ''}`}
              >
                {isCall ? (
                  <TrendingUp className="h-3 w-3" />
                ) : (
                  <TrendingDown className="h-3 w-3" />
                )}
                <span className="font-semibold">{asset.shortLabel}</span>
                <span dir="ltr" className="font-mono text-[10px] tabular-nums">
                  {faDigits(pred.confidence)}٪
                </span>
                <span className="text-[9px] text-slate-500">{pred.tf === '15m' ? '۱۵m' : '۵m'}</span>
              </button>
            );
          }

          // چیپ WAIT نزدیک‌ترین — با عامل غالب
          return (
            <button
              key={pred.assetId}
              type="button"
              onClick={() => onSelectAsset(pred.assetId)}
              title={`${asset.label} — WAIT: ${factorShort ?? ''} · برای مشاهدهٔ جزئیات کلیک کنید`}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111827]/70 px-2 py-1 text-[11px] text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-200"
            >
              <Clock className="h-3 w-3 text-slate-500" />
              <span className="font-medium">{asset.shortLabel}</span>
              {factorShort && <span className="text-[9px] text-amber-400/80">{factorShort}</span>}
            </button>
          );
        })}

        {hiddenCount > 0 && (
          <span
            className="shrink-0 rounded-md border border-[#1E293B] bg-[#111827]/80 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-slate-500"
            title="فرصت‌های فعال بیشتر — در فهرست دارایی‌ها با ستارهٔ «برتر» مرتب شده‌اند"
          >
            +{faDigits(hiddenCount)}
          </span>
        )}
      </div>

      {/* توضیح صادقانهٔ حالت صفر */}
      {actionable.length === 0 && !scanningAll && nearest.length > 0 && (
        <span className="w-full text-[10px] leading-4 text-slate-500" title="مبنای داده: probe_signal_rate روی کندل‌های واقعی">
          در اسکن آخر، هیچ دارایی‌ای به هم‌گرایی کامل ۱۶ گیت نرسید — موتور برای حفظ سرمایه WAIT می‌دهد؛ نزدیک‌ترین‌ها با عامل غالب بالا آمده‌اند.
        </span>
      )}
    </section>
  );
}
