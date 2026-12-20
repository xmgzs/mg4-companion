import { useMemo } from 'react';
import type { Trip } from '../../data/ha/measurements';
import { tripSampleMetrics } from '../../data/tripSampleMetrics';
import { value } from '../../ui/components';
import { MotionValue } from './MotionValue';
import { Icon } from '../../ui/Icon';

/**
 * 驾驶评分（本地估算）。零跑云端不提供评分字段，这里用已有数据合成一个 0–100 的参考分：
 * - 优先用「续航达成率」（起止表显续航差 vs 实测里程），这是最贴近驾驶习惯的客观指标；
 * - 续航不可比时，退化为按百公里电耗相对 13.5 kWh/100km 基准（越低越好）的估算；
 * - 两者都缺失时返回 null（不展示评分）。
 */
export function tripScore(trip: Trip, samples: Parameters<typeof tripSampleMetrics>[1]): number | null {
  const { achievement } = tripSampleMetrics(trip, samples);
  if (achievement != null && Number.isFinite(achievement) && achievement > 0) {
    // 达成率 100% = 满分；低于 60% 逐步趋近 0；高于 100% 封顶。
    return Math.round(Math.max(0, Math.min(100, (achievement - 60) / 40 * 100)));
  }
  const eff = trip.efficiency;
  if (eff != null && Number.isFinite(eff) && eff > 0) {
    // 电耗 10 → 约 100，电耗 20 → 约 40，线性外推并封顶。
    return Math.round(Math.max(0, Math.min(100, 100 - (eff - 10) * 6)));
  }
  return null;
}

export function TripScore({ trip, samples }: { trip: Trip; samples: Parameters<typeof tripSampleMetrics>[1] }) {
  const score = useMemo(() => tripScore(trip, samples), [trip, samples]);
  const socUsed = trip.socStart != null && trip.socEnd != null ? trip.socStart - trip.socEnd : null;
  const rangeUsed = trip.rangeStartKm != null && trip.rangeEndKm != null ? trip.rangeStartKm - trip.rangeEndKm : null;
  const energyUsed = trip.energyKwh;

  // 没有任何可展示数据时直接不渲染整块。
  const hasAny = score != null || socUsed != null || rangeUsed != null || energyUsed != null;
  if (!hasAny) return null;

  const pct = score ?? 0;
  const circumference = 2 * Math.PI * 46; // r = 46
  const dash = score == null ? 0 : circumference * (pct / 100);
  const grade = score == null ? '—' : score >= 85 ? '优秀' : score >= 70 ? '良好' : score >= 55 ? '一般' : '待改善';

  return <section className="trip-score" aria-label="行程概览">
    <div className="trip-score-ring">
      <svg viewBox="0 0 120 120" role="img" aria-label={score == null ? '暂无驾驶评分' : '驾驶评分 ' + score + ' 分'}>
        <circle cx="60" cy="60" r="46" fill="none" stroke="var(--card-2)" strokeWidth="9" />
        {score != null && <circle cx="60" cy="60" r="46" fill="none" stroke="var(--accent)" strokeWidth="9"
          strokeLinecap="round" strokeDasharray={dash + ' ' + circumference}
          transform="rotate(-90 60 60)" pathLength={circumference} />}
      </svg>
      <span aria-live="polite"><b><MotionValue text={score == null ? '—' : String(score)} /></b>
        {score != null && <small>分</small>}<em>{grade}</em></span>
    </div>
    <div className="trip-score-stats">
      <div className="trip-score-stat"><span><Icon name="battery" size={14} />耗 SOC</span>
        <b>{socUsed == null ? '—' : value(socUsed, 0)}<small>%</small></b></div>
      <div className="trip-score-stat"><span><Icon name="route" size={14} />耗续航</span>
        <b>{rangeUsed == null ? '—' : value(rangeUsed, 0)}<small>km</small></b></div>
      <div className="trip-score-stat"><span><Icon name="bolt" size={14} />耗电</span>
        <b>{energyUsed == null ? '—' : value(energyUsed, 1)}<small>kWh</small></b></div>
    </div>
  </section>;
}
