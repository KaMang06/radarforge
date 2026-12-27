// ============================================================
// /api/analytics —— 数据回流（导入公众号后台/CSV 指标 → 复盘 → 反哺选题池）
// GET  ：?reflect=1 触发一次数据复盘（把高/低互动写成选题）；否则列指标 + 高/低榜
// POST ：{ items: [{title|key, views, likes, shares, at?}], reflect?: true }
//        导入指标（按标题去重），可选 reflect 直接反哺选题池
// ============================================================

import { NextResponse } from "next/server"
import { importAnalytics, listAnalytics, reflectOnAnalytics, type AnalyticsItem } from "@/lib/analytics"
import { requireAppAuth } from "@/lib/auth"

export async function GET(req: Request) {
  const reflect = new URL(req.url).searchParams.get("reflect") === "1"
  if (reflect) {
    const r = await reflectOnAnalytics()
    return NextResponse.json({ ok: true, ...r, message: `数据复盘完成：新写 ${r.created.length} 条选题进选题池` })
  }
  const out = await listAnalytics()
  return NextResponse.json({ ok: true, ...out, message: `${out.items.length} 条指标（高/低互动各 ${out.top.length}/${out.low.length}）` })
}

export async function POST(req: Request) {
  const denied = await requireAppAuth(req)
  if (denied) return denied
  try {
    const body = (await req.json()) as { items?: Partial<AnalyticsItem>[]; reflect?: boolean }
    const items = Array.isArray(body.items) ? body.items : []
    const imp = await importAnalytics(items)
    let reflected: { created: string[] } | null = null
    if (body.reflect) reflected = await reflectOnAnalytics()
    return NextResponse.json({
      ok: true,
      ...imp,
      ...(reflected ? { reflected: reflected.created } : {}),
      message: `导入 ${imp.imported} 条指标（库存 ${imp.total}）${reflected ? `；复盘新写 ${reflected.created.length} 条选题` : ""}`,
    })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 })
  }
}
