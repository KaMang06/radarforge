import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { runDigestWorkflow, MAX_DIGEST_ITEMS, type DigestWorkflowParams } from "@/lib/workflows"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// ============================================================
// /api/workflows —— 固定工作流触发 + 结果查询
//
// POST { name?: "dailyDigest", params: { count, contentTypes[], autoPublish, gateOnBlock } }
//   立即受理、后台顺序生成（分钟级，不阻塞 HTTP），遇配额早停。
//   进度看 /api/runs 列表（每条成一个 article run）+ 下方 last。
// GET  返回上一次 digest 结果 + 当前可用工作流与参数上限。
// ============================================================

const LAST_KEY = "workflow:digest:last"

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { name?: string; params?: Partial<DigestWorkflowParams> }
    if (body.name && body.name !== "dailyDigest") {
      return NextResponse.json({ error: `未知工作流：${body.name}（目前只有 dailyDigest）` }, { status: 400 })
    }
    const p = body.params ?? {}
    const count = Math.min(MAX_DIGEST_ITEMS, Math.max(1, Math.floor(Number(p.count ?? 0)) || 1))
    const contentTypes = (Array.isArray(p.contentTypes) ? p.contentTypes : [])
      .map((x) => String(x).slice(0, 60))
      .filter(Boolean)
      .slice(0, 12)
    const params: DigestWorkflowParams = {
      count,
      contentTypes,
      autoPublish: p.autoPublish === true, // 安全默认：默认不自动发布，显式传 true 才推草稿箱
      gateOnBlock: p.gateOnBlock === "force" ? "force" : "hold",
      ...(p.persona ? { persona: String(p.persona).slice(0, 40) } : {}),
      ...(p.lengthTier ? { lengthTier: String(p.lengthTier).slice(0, 20) } : {}),
      ...(p.theme ? { theme: String(p.theme).slice(0, 40) } : {}),
    }

    void runDigestWorkflow(params)
      .then(async (r) => {
        if (r.alreadyRunning) return // 已在跑的批次会自己写 LAST_KEY，不占位覆盖
        const last = { at: new Date().toISOString(), ...r }
        await db.settingKV
          .upsert({ where: { key: LAST_KEY }, update: { value: JSON.stringify(last) }, create: { key: LAST_KEY, value: JSON.stringify(last) } })
          .catch(() => {})
      })
      .catch(async (e) => {
        // 诚实留痕：顶层异常不静默吞掉——写 LAST_KEY 失败标记 + automation 日志
        const last = { at: new Date().toISOString(), ok: false, error: (e as Error).message.slice(0, 300), count: 0, published: 0, gated: 0, failed: 0 }
        await db.settingKV
          .upsert({ where: { key: LAST_KEY }, update: { value: JSON.stringify(last) }, create: { key: LAST_KEY, value: JSON.stringify(last) } })
          .catch(() => {})
        try {
          const { appendAutomationLog } = await import("@/lib/automation")
          await appendAutomationLog({ task: "dailyDigest", at: new Date().toISOString(), ok: false, message: `digest 顶层异常：${(e as Error).message.slice(0, 160)}`, trigger: "auto" })
        } catch {
          /* 日志落库再失败也不再抛 */
        }
      })

    return NextResponse.json({
      ok: true,
      started: true,
      message: `每日 digest 已受理：生成 ${count} 条（类型 ${contentTypes.length ? contentTypes.join("、") : "自主"} → 自动发布=${params.autoPublish ? "开" : "关"}，门禁=${params.gateOnBlock}）；重复触发会被并发锁挡下，进度看 GET /api/workflows 与自动化日志。`,
    })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}

export async function GET() {
  try {
    const row = await db.settingKV.findUnique({ where: { key: LAST_KEY } })
    let last: unknown = null
    try {
      last = row ? JSON.parse(row.value) : null
    } catch {
      last = null
    }
    return NextResponse.json({ workflows: ["dailyDigest"], maxItems: MAX_DIGEST_ITEMS, last })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
