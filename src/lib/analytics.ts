// ============================================================
// analytics.ts —— 数据回流（竞品缺口 #2）：公众号后台/CSV 指标 → 存 → 复盘 → 反哺选题池
// 闭环：导入阅读/在看/分享 → engagementRate 排名 → 高/低互动条目写成 source=report 的选题
//      进选题池（digest 会自然选中），形成"数据 → 选题"的飞轮。
// 存 SettingKV（免 Prisma 迁移）；纯函数（engagementRate/去重）可离线测。
// ============================================================

import { db } from "@/lib/db"
import { engagementRate, normKey } from "./analytics-pure"
export { engagementRate }

const KEY = "analytics:items"
const CAP = 200

export interface AnalyticsItem {
  key: string
  title: string
  views?: number
  likes?: number
  shares?: number
  at?: string
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined)

async function readItems(): Promise<AnalyticsItem[]> {
  const row = await db.settingKV.findUnique({ where: { key: KEY } }).catch(() => null)
  if (!row) return []
  try {
    const p = JSON.parse(row.value) as unknown
    return Array.isArray(p) ? (p as AnalyticsItem[]) : []
  } catch {
    console.warn("[analytics] items JSON 损坏，按空处理（留痕）")
    return []
  }
}

async function writeItems(items: AnalyticsItem[]): Promise<void> {
  await db.settingKV.upsert({ where: { key: KEY }, create: { key: KEY, value: JSON.stringify(items) }, update: { value: JSON.stringify(items) } })
}

/** 导入/更新一批指标（按 key=规范化标题去重，保留最近 CAP 条）。 */
export async function importAnalytics(rows: Partial<AnalyticsItem>[]): Promise<{ imported: number; total: number }> {
  const items = await readItems()
  const idx = new Map(items.map((x) => [x.key, x]))
  for (const r of rows) {
    const title = String(r.title ?? "").trim()
    if (!title) continue
    const key = String(r.key ?? normKey(title))
    idx.set(key, {
      key,
      title: title.slice(0, 120),
      views: num(r.views),
      likes: num(r.likes),
      shares: num(r.shares),
      at: String(r.at ?? new Date().toISOString()),
    })
  }
  const arr = [...idx.values()].slice(-CAP)
  await writeItems(arr)
  return { imported: rows.length, total: arr.length }
}

export async function listAnalytics(): Promise<{ items: AnalyticsItem[]; top: AnalyticsItem[]; low: AnalyticsItem[] }> {
  const items = await readItems()
  const withV = items.filter((x) => (x.views ?? 0) > 0)
  const ranked = [...withV].sort((a, b) => engagementRate(b) - engagementRate(a))
  return { items, top: ranked.slice(0, 3), low: ranked.slice(-3).reverse() }
}

/** 数据复盘 → 反哺选题池：把高/低互动条目写成 source=report 的选题（去重，不覆盖既有）。 */
export async function reflectOnAnalytics(): Promise<{ created: string[] }> {
  const { top, low } = await listAnalytics()
  const created: string[] = []
  const seen = new Set<string>()
  const add = async (title: string, angle: string, score: number) => {
    const exists = await db.idea.findFirst({ where: { title } })
    if (exists || seen.has(title)) return
    await db.idea.create({ data: { title: title.slice(0, 160), angle: angle.slice(0, 200), score, status: "new", source: "report" } })
    created.push(title)
    seen.add(title)
  }
  for (const t of top) {
    await add(`数据复盘·高互动：${t.title}`, `阅读 ${t.views}、点赞 ${t.likes ?? 0}、分享 ${t.shares ?? 0}；做续集 / 深挖 / 换平台分发`, 0.9)
  }
  for (const l of low) {
    await add(`数据复盘·互动偏低：${l.title}`, `阅读 ${l.views} 但互动低；换开头钩子 / 调标题党度 / 换角度重做`, 0.5)
  }
  return { created }
}
