// ============================================================
// analytics-pure.ts —— 数据回流纯函数（零依赖，可离线测）
// ============================================================

export interface AnalyticsMetric {
  views?: number
  likes?: number
  shares?: number
}

/** 互动率 =（点赞 + 3×分享）/ 阅读；无阅读记 0。分享权重更高（真实留存信号）。 */
export function engagementRate(it: AnalyticsMetric): number {
  const v = it.views ?? 0
  if (v <= 0) return 0
  return ((it.likes ?? 0) + 3 * (it.shares ?? 0)) / v
}

/** 规范化去重键：小写、截 80。纯函数。 */
export function normKey(t: string): string {
  return t.trim().slice(0, 80).toLowerCase()
}
