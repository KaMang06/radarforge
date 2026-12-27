// ============================================================
// /api/benchmark —— 对标账号爆款雷达
// POST ：{ account?, hotTitles: string[] } 把一批对标爆款标题拆角度 → 进选题池（去重）
// GET  ：?account=<名> 列该对标已生成的复刻选题
// ============================================================

import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { runBenchmark } from "@/lib/benchmark"
import { requireAppAuth } from "@/lib/auth"

export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get("account") ?? ""
  const ideas = account
    ? await db.idea.findMany({ where: { angle: { contains: `对标 ${account}` }, status: "new" }, take: 50, orderBy: { score: "desc" } })
    : await db.idea.findMany({ where: { source: "ai", angle: { contains: "对标" } }, take: 50, orderBy: { score: "desc" } })
  return NextResponse.json({ ok: true, count: ideas.length, ideas, message: `对标复刻选题 ${ideas.length} 条` })
}

export async function POST(req: Request) {
  const denied = await requireAppAuth(req)
  if (denied) return denied
  try {
    const body = (await req.json()) as { account?: string; hotTitles?: string[] }
    const hotTitles = Array.isArray(body.hotTitles) ? body.hotTitles : []
    if (hotTitles.length === 0) return NextResponse.json({ error: "hotTitles 不能为空（给一批对标爆款标题）" }, { status: 400 })
    const out = await runBenchmark({ account: body.account, hotTitles })
    return NextResponse.json({ ok: true, ...out, message: `已写 ${out.created.length} 条对标复刻选题进选题池（去重后）` })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 })
  }
}
