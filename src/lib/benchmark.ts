// ============================================================
// benchmark.ts —— 对标账号爆款雷达（竞品缺口 #3）：订阅对标号 → 抓/给一批爆款标题 → 拆角度 → 进选题池
// 现在偏"资讯驱动"，这里补"对标驱动"：把对标号的爆款转成可复刻角度的选题。
// 纯函数 planBenchmarkIdeas 无 LLM/零配额，可离线测；角度为启发式，后续可再让 LLM 深化。
// ============================================================

import { db } from "@/lib/db"
import { planBenchmarkIdeas, type BenchmarkPlan } from "./benchmark-pure"
export { planBenchmarkIdeas, type BenchmarkPlan }

/** 把一批爆款标题写进选题池（去重，不覆盖既有）。 */
export async function runBenchmark(params: { account?: string; hotTitles: string[] }): Promise<{ created: string[]; total: number }> {
  const plans = planBenchmarkIdeas(params.hotTitles ?? [], params.account ?? "")
  const created: string[] = []
  for (const p of plans) {
    const ex = await db.idea.findFirst({ where: { title: p.title } })
    if (ex) continue
    await db.idea.create({ data: { title: p.title, angle: p.angle, score: p.score, status: "new", source: p.source } })
    created.push(p.title)
  }
  return { created, total: plans.length }
}
