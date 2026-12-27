// ============================================================
// benchmark-pure.ts —— 对标爆款雷达纯函数（零 LLM / 零配额，可离线测）
// ============================================================

export interface BenchmarkPlan {
  title: string
  angle: string
  score: number
  source: string
}

/** 一批爆款标题 → 复刻角度选题（启发式角度，后续可再让 LLM 深化；无 LLM、离线可测）。 */
export function planBenchmarkIdeas(hotTitles: string[], account: string): BenchmarkPlan[] {
  const acc = (account || "对标号").trim().slice(0, 40)
  const clean = hotTitles.map((t) => String(t).trim()).filter(Boolean).slice(0, 30)
  return clean.map((t, i) => ({
    title: `对标复刻：${t.slice(0, 60)}`,
    angle: `对标 ${acc} 爆款（${i + 1}/${clean.length}）——换更具体切口：加数据 / 案例 / 反常识点，或做"我们实测"版本`,
    score: 0.7,
    source: "ai",
  }))
}
