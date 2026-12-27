// ============================================================
// test-analytics-offline.ts —— 数据回流 / 爆款雷达 纯函数离线自测（零 DB / 零 LLM）
// 运行：node --experimental-strip-types scripts/test-analytics-offline.ts
// ============================================================

import { engagementRate, normKey } from "../src/lib/analytics-pure.ts"
import { planBenchmarkIdeas } from "../src/lib/benchmark-pure.ts"

let pass = 0
let fail = 0
function assert(cond: boolean, name: string, extra = ""): void {
  if (cond) {
    pass++
    console.log(`  ✓ ${name}`)
  } else {
    fail++
    console.log(`  ✗ ${name}${extra ? `  → ${extra}` : ""}`)
  }
}

// ---------- engagementRate（分享权重 3） ----------
assert(engagementRate({ views: 100, likes: 10, shares: 10 }) === 0.4, "10 赞 + 30（10 分享×3）/100 = 0.4")
assert(engagementRate({ views: 0, likes: 5, shares: 5 }) === 0, "无阅读 → 0")
assert(engagementRate({}) === 0, "空 → 0")
assert(engagementRate({ views: 100, shares: 1 }) > engagementRate({ views: 100, likes: 1 }), "同阅读下，分享权重高于点赞")

// ---------- normKey ----------
assert(normKey("  AI 大模型 ") === "ai 大模型", "去首尾空白 + 小写")
assert(normKey("x".repeat(200)).length === 80, "截 80")

// ---------- planBenchmarkIdeas（无 LLM、去空、限 30、带角度） ----------
{
  const plans = planBenchmarkIdeas(["  标题A ", "", "标题B", "x".repeat(80)], "某对标号")
  assert(plans.length === 3, "去空后 3 条", `got ${plans.length}`)
  assert(plans[0].title === "对标复刻：标题A", "标题前缀「对标复刻：」+ 去空白", plans[0].title)
  assert(plans[0].angle.includes("某对标号"), "角度含对标号名", plans[0].angle)
  assert(plans.every((p) => p.source === "ai" && p.score === 0.7), "source=ai / score=0.7")
  assert(planBenchmarkIdeas(Array.from({ length: 50 }, (_, i) => `t${i}`), "").length === 30, "上限 30")
}

console.log(`━━━ 结果：${pass} 通过 / ${fail} 失败 ━━`)
process.exit(fail === 0 ? 0 : 1)
