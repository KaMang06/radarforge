import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { ensureDefaultFeeds, refreshFeeds, promoteItemToIdea } from "@/lib/sources/rss"
import { requireAppAuth } from "@/lib/auth"
import { assertPublicUrl } from "@/lib/security/ssrf-guard"
import { rsshubFeedUrl, DEFAULT_RSSHUB_BASE } from "@/lib/rsshub"

export const dynamic = "force-dynamic"

// ---------- GET：源列表 + 统计 + 最近条目（首次访问自动播种默认源） ----------
export async function GET() {
  const added = await ensureDefaultFeeds()
  const feeds = await db.sourceFeed.findMany({
    orderBy: [{ category: "asc" }, { createdAt: "asc" }],
    include: { _count: { select: { items: true } } },
  })
  const items = await db.feedItem.findMany({
    where: { status: "new" },
    orderBy: { createdAt: "desc" },
    take: 30,
    include: { feed: { select: { name: true, category: true } } },
  })
  const okCount = feeds.filter((f) => f.lastStatus === "ok").length
  const rsshubBaseRow = await db.settingKV.findUnique({ where: { key: "rsshub:base" } }).catch(() => null)
  return NextResponse.json({
    feeds,
    items,
    rsshubBase: rsshubBaseRow?.value ? String(rsshubBaseRow.value) : DEFAULT_RSSHUB_BASE,
    stats: {
      total: feeds.length,
      active: feeds.filter((f) => f.active).length,
      ok: okCount,
      error: feeds.filter((f) => f.lastStatus === "error").length,
      pending: feeds.filter((f) => f.lastStatus === "pending").length,
      items: await db.feedItem.count(),
      promoted: await db.feedItem.count({ where: { status: "promoted" } }),
      seededNow: added,
    },
  })
}

// ---------- POST：refresh（全量或定向刷新）/ promote（转选题）/ add（加源） ----------
// body.feedIds?: string[] → 只刷指定源（与 PATCH url 变更重抓的定向能力对称，方案 D6；
// 不传即全量——既有调用方零影响）
export async function POST(req: Request) {
  const __auth = await requireAppAuth(req)
  if (__auth) return __auth
  try {
    const body = (await req.json()) as { action?: string; itemId?: string; name?: string; url?: string; category?: string; limit?: number; feedIds?: unknown; feeds?: unknown; activate?: boolean; rsshubBase?: string }
    const action = body.action ?? "refresh"

    if (action === "refresh") {
      const feedIds = Array.isArray(body.feedIds)
        ? body.feedIds.filter((x): x is string => typeof x === "string" && x.length > 0)
        : undefined
      const results = await refreshFeeds({
        limit: body.limit && body.limit > 0 ? body.limit : undefined,
        ...(feedIds && feedIds.length > 0 ? { feedIds } : {}),
      })
      const inserted = results.reduce((s, r) => s + r.inserted, 0)
      const notModified = results.filter((r) => r.notModified).length
      return NextResponse.json({
        results,
        summary: {
          feeds: results.length,
          ok: results.filter((r) => r.status === "ok").length,
          error: results.filter((r) => r.status === "error").length,
          inserted,
          stale: results.reduce((s, r) => s + r.stale, 0),
          known: results.reduce((s, r) => s + r.known, 0),
          duplicates: results.reduce((s, r) => s + r.duplicates, 0),
          notModified, // ETag 304 命中数（未变化源零正文传输，aihot-access P1 票 03）
        },
        message: `${results.length} 个源已刷新：新增 ${inserted} 条（${notModified} 个源未变化零传输，${results.filter((r) => r.status === "error").length} 个源失败已留痕）`,
      })
    }

    if (action === "promote") {
      if (!body.itemId) return NextResponse.json({ error: "itemId 不能为空" }, { status: 400 })
      const out = await promoteItemToIdea(body.itemId)
      return NextResponse.json({ ...out, message: `已转选题：「${out.title.slice(0, 40)}」` })
    }

    if (action === "add") {
      const name = (body.name ?? "").trim()
      const url = (body.url ?? "").trim()
      if (!name || !url) return NextResponse.json({ error: "name 和 url 不能为空" }, { status: 400 })
      if (!/^https?:\/\//i.test(url)) return NextResponse.json({ error: "url 必须以 http(s):// 开头" }, { status: 400 })
      try {
        assertPublicUrl(url) // SSRF：拒绝把源指向内网/环回/云 metadata（攻击者可控 URL 入口）
      } catch (e) {
        return NextResponse.json({ error: (e as Error).message }, { status: 400 })
      }
      const exists = await db.sourceFeed.findUnique({ where: { url } })
      if (exists) return NextResponse.json({ error: "该源已存在" }, { status: 400 })
      const feed = await db.sourceFeed.create({
        data: { name: name.slice(0, 60), url: url.slice(0, 500), category: (body.category ?? "自定义").slice(0, 20) },
      })
      return NextResponse.json({ feed, message: "已添加，点「刷新全部」验证连通性" })
    }

    if (action === "set-rsshub-base") {
      // 设 RSSHub 实例 base（自托管常为本机回环，故不走 assertPublicUrl；只要求 http(s) 合法）
      const b = String(body.rsshubBase ?? "").trim()
      if (!/^https?:\/\/[^\s]+\.[^\s]+/i.test(b) && !/^https?:\/\/(localhost|127\.|10\.|192\.168\.|\[?::1?\]?)[:\s]/i.test(b)) {
        return NextResponse.json({ error: "RSSHub base 需为合法 http(s) 地址（公共实例或自托管，如 https://rsshub.app 或 http://127.0.0.1:1200）" }, { status: 400 })
      }
      const norm = b.replace(/\/+$/, "")
      await db.settingKV.upsert({ where: { key: "rsshub:base" }, create: { key: "rsshub:base", value: norm }, update: { value: norm } })
      return NextResponse.json({ ok: true, rsshubBase: norm, message: `RSSHub base 已设为 ${norm}（后续 import 的 rsshub 源与刷新用它；已入库的 rsshub 源 url 需重导才换 base）` })
    }

    if (action === "import") {
      // 批量导入源目录（如 newsnook upstream.json 过滤后的子集）：按 url 去重 + SSRF 闸；默认 active=false 防爆日刷新配额
      // 支持两类条目：直连 {url} 与 RSSHub {rsshub_route}（后者拼 <base><route>，base 可经 rsshubBase 指定/自托管）
      const list = Array.isArray(body.feeds) ? (body.feeds as Record<string, unknown>[]) : []
      const activate = body.activate === true
      const bodyBase = String(body.rsshubBase ?? "").trim()
      if (bodyBase) {
        await db.settingKV
          .upsert({ where: { key: "rsshub:base" }, create: { key: "rsshub:base", value: bodyBase }, update: { value: bodyBase } })
          .catch(() => {})
      }
      const storedBase = await db.settingKV.findUnique({ where: { key: "rsshub:base" } }).catch(() => null)
      const effectiveBase = bodyBase || (storedBase?.value ? String(storedBase.value) : "")
      let created = 0
      let existed = 0
      let skipped = 0
      for (const raw of list) {
        const name = String(raw.name ?? raw.title ?? "").trim()
        let url = String(raw.url ?? "").trim()
        const route = String(raw.rsshub_route ?? "").trim()
        if (!url && route) url = rsshubFeedUrl(effectiveBase || undefined, route) // RSSHub 源：base+route
        if (!name || !/^https?:\/\//i.test(url)) {
          skipped++
          continue
        }
        try {
          assertPublicUrl(url) // 与新增源一致的 SSRF 闸（拒绝内网/环回/云 metadata）
        } catch {
          skipped++
          continue
        }
        const site = (() => {
          try {
            return new URL(url).hostname
          } catch {
            return ""
          }
        })()
        const cat = String(raw.category ?? "资讯（导入）").slice(0, 20)
        const existing = await db.sourceFeed.findUnique({ where: { url } })
        if (existing) {
          existed++
          continue
        }
        await db.sourceFeed.create({
          data: { name: name.slice(0, 60), url: url.slice(0, 500), category: cat, site, active: activate },
        })
        created++
      }
      return NextResponse.json({
        ok: true,
        created,
        existed,
        skipped,
        activated: activate,
        message: `导入 ${created} 个新源（${existed} 已存在、${skipped} 跳过）；当前${activate ? "全部启用" : "默认未启用（active=false，进「源」面板按需勾选再开，避免日刷新配额爆炸）"}`,
      })
    }

    return NextResponse.json({ error: `未知 action：${action}` }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}

// ---------- PATCH：启停 / 编辑源（P0-2 子集更新） ----------
// body: { id, active? }                          → 启停（原有语义）
// body: { id, name? / url? / category? / proxyUrl? } → 编辑任意子集
//   - url 变更：保留 http(s) 前缀 + 查重校验，更新后触发一次定向重抓验证
//     （复用 refreshFeeds 的 feedIds 定向刷新；失败不阻断保存，仅在 recheck 留痕）
//   - proxyUrl：空串 = 清除按源代理；非空须 http(s):// 前缀
//   - 历史条目全部保留（对比删除重建的级联丢失）
export async function PATCH(req: Request) {
  const __auth = await requireAppAuth(req)
  if (__auth) return __auth
  try {
    const body = (await req.json()) as {
      id?: string
      active?: boolean
      name?: string
      url?: string
      category?: string
      proxyUrl?: string
    }
    if (!body.id) return NextResponse.json({ error: "id 不能为空" }, { status: 400 })
    const existing = await db.sourceFeed.findUnique({ where: { id: body.id } })
    if (!existing) return NextResponse.json({ error: "源不存在（可能已删除，请刷新列表）" }, { status: 404 })

    // ---- 启停（原有语义，无编辑字段时走此分支） ----
    const hasEdit = ["name", "url", "category", "proxyUrl"].some((k) => body[k as keyof typeof body] !== undefined)
    if (!hasEdit) {
      if (typeof body.active !== "boolean") {
        return NextResponse.json({ error: "没有可更新字段（active 或 name/url/category/proxyUrl 至少其一）" }, { status: 400 })
      }
      const feed = await db.sourceFeed.update({ where: { id: body.id }, data: { active: body.active } })
      return NextResponse.json({ feed })
    }

    // ---- 编辑（子集更新；启停与编辑可并存） ----
    const data: { active?: boolean; name?: string; url?: string; category?: string; proxyUrl?: string } = {}
    if (typeof body.active === "boolean") data.active = body.active

    if (body.name !== undefined) {
      const name = body.name.trim()
      if (!name) return NextResponse.json({ error: "名称不能为空" }, { status: 400 })
      data.name = name.slice(0, 60)
    }

    let urlChanged = false
    if (body.url !== undefined) {
      const url = body.url.trim()
      if (!url) return NextResponse.json({ error: "url 不能为空" }, { status: 400 })
      if (!/^https?:\/\//i.test(url)) return NextResponse.json({ error: "url 必须以 http(s):// 开头" }, { status: 400 })
      try {
        assertPublicUrl(url) // SSRF：编辑 url 同样拒绝内网/环回/云 metadata
      } catch (e) {
        return NextResponse.json({ error: (e as Error).message }, { status: 400 })
      }
      if (url !== existing.url) {
        const dup = await db.sourceFeed.findUnique({ where: { url } })
        if (dup && dup.id !== body.id) return NextResponse.json({ error: "该 url 已被其他源使用" }, { status: 400 })
        data.url = url.slice(0, 500)
        urlChanged = true
      }
    }

    if (body.category !== undefined) data.category = body.category.trim().slice(0, 20) || "自定义"

    if (body.proxyUrl !== undefined) {
      const proxy = body.proxyUrl.trim()
      if (proxy && !/^https?:\/\//i.test(proxy)) {
        return NextResponse.json({ error: "代理地址必须以 http(s):// 开头（如 http://127.0.0.1:7890），留空则清除" }, { status: 400 })
      }
      data.proxyUrl = proxy.slice(0, 300)
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: "没有实际变更（与现有值相同）" }, { status: 400 })
    }

    const feed = await db.sourceFeed.update({ where: { id: body.id }, data })

    // ---- url 变更 → 定向重抓验证（不阻断保存，结果进 recheck） ----
    let recheck: { status: string; fetched: number; error: string } | undefined
    if (urlChanged) {
      try {
        const [r] = await refreshFeeds({ feedIds: [body.id], perFeedTimeoutMs: 15_000 })
        recheck = r
          ? { status: r.status, fetched: r.fetched, error: r.error }
          : { status: "skipped", fetched: 0, error: "源已停用，未重抓（启用后再验证）" }
      } catch (e) {
        recheck = { status: "error", fetched: 0, error: (e as Error).message.slice(0, 160) }
      }
    }

    return NextResponse.json({
      feed,
      ...(recheck ? { recheck } : {}),
      message: urlChanged
        ? recheck?.status === "ok"
          ? `已保存并重抓验证：抓到 ${recheck.fetched} 条（历史条目全部保留）`
          : `已保存（历史条目保留）；新地址重抓未成功：${recheck?.error?.slice(0, 80) ?? "未知"}——可点「刷新全部」重试`
        : "已保存（历史条目全部保留）",
    })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}

// ---------- DELETE：删源（级联删条目） ----------
export async function DELETE(req: Request) {
  const { searchParams } = new URL(req.url)
  const id = searchParams.get("id")
  if (!id) return NextResponse.json({ error: "id 不能为空" }, { status: 400 })
  await db.sourceFeed.delete({ where: { id } })
  return NextResponse.json({ ok: true })
}
