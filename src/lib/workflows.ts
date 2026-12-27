// ============================================================
// workflows.ts —— 固定工作流（P3：每日 n 条 → 公众号）
// 复用既有接缝，不新增模型表（批次结果走 SettingKV）：
//   选题池/雷达话题 → 顺序批量 article run（控 LLM/生图配额，遇 429 早停）
//   → 发布门禁（与 /api/runs/[id]/actions 共用单一事实源 computePublishGate）
//   → 自动发微信（草稿箱 / 粘贴加固）。
// 诚实边界：微信 API 群发受平台政策限制，本工作流最多推进到
//   「自动进草稿箱 + 一键群发」；未配服务号则落到「复制加固 HTML」。
// 并发保护：进程内 in-flight 锁（单实例部署；多实例需再叠 SettingKV 锁）。
// ============================================================

import { db } from "@/lib/db"
import { createArticleRun, executeArticleRun } from "@/lib/runtime/run-manager"
import { publishWechat, type PublishOutcome } from "@/lib/publish/wechat"
import { computePublishGate, type PublishGateInput, type PublishGateResult } from "@/lib/publish/publish-gate"
export { computePublishGate, type PublishGateInput, type PublishGateResult }

/** 单次 digest 生成条数上限（防误点打穿配额） */
export const MAX_DIGEST_ITEMS = 10

export interface DigestWorkflowParams {
  /** 生成条数 n（1..MAX_DIGEST_ITEMS） */
  count: number
  /** 指定类型/领域（多选）；空 = AI 自主选题 */
  contentTypes: string[]
  /** 生成后自动走发布门禁 + 发微信 */
  autoPublish: boolean
  /** 门禁拦截策略：hold=拦下留你审（默认）| force=拦了也强发（自担风险） */
  gateOnBlock: "hold" | "force"
  /** 写作人格 / 篇幅档位 / 排版主题（空=设置中心默认） */
  persona?: string
  lengthTier?: string
  theme?: string
}

export interface DigestItemResult {
  index: number
  ideaTitle: string
  runId?: string
  status: "published" | "gated" | "failed" | "skipped"
  note: string
}

export interface DigestWorkflowResult {
  ok: boolean
  /** 实际生成的 run 数（可能 < requested，见 shortfall） */
  count: number
  /** 请求的条数 n */
  requested: number
  published: number
  gated: number
  failed: number
  /** 发布按微信链路分层：draft=进草稿箱（需认证服务号），paste=待手动粘贴加固 HTML */
  publishedByLevel?: { draft: number; paste: number }
  /** 选题池不足导致短数时说明 */
  shortfall?: string
  /** 配额受限提前停止说明 */
  stoppedEarly?: string
  /** 并发锁：已有 digest 在跑时返回（不重复选题/不重复发布） */
  alreadyRunning?: boolean
  items: DigestItemResult[]
}

// ============================================================
// 发布门禁：单一事实源（纯函数 + DB 薄包装）
// 判据：无审稿记录 / 末轮均分 < 7.0 / 原子断言 gateBlocked（缺省阈值 0.3、无据率缺省 0）。
// /api/runs/[id]/actions(action=publish) 与本文件都用它，避免两份并行实现漂移。
// ============================================================

// computePublishGate 与类型已抽到 @/lib/publish/publish-gate（纯函数、零依赖、可离线测试），
// 上方 re-export 保持兼容；此处保留 DB 薄包装。

/** DB 薄包装：读 run（含审稿）→ computePublishGate */
export async function evaluatePublishGate(runId: string): Promise<PublishGateResult> {
  const run = await db.agentRun.findUnique({ where: { id: runId }, include: { reviews: { orderBy: { round: "asc" } } } })
  if (!run) return { blocked: true, reasons: ["无 run 记录"] }
  const lastReview = run.reviews[run.reviews.length - 1] ?? null
  return computePublishGate({ artifactsJson: run.artifacts || null, lastAverage: lastReview ? lastReview.average : null })
}

/**
 * 选 n 个选题：
 *   指定类型 → 轮流分配到各方向，每方向优先命中一个未用灵感（选题池），命中不到用「方向 + 角度」自由选题兜底；
 *   未指定（AI 自主）→ 灵感池按分 → 活跃雷达话题 → 通用方向兜底。
 * 全程去重，最多 n 条。
 */
async function pickDigestTopics(params: DigestWorkflowParams): Promise<{ ideaTitle: string; ideaAngle?: string; ideaId?: string }[]> {
  const n = Math.min(MAX_DIGEST_ITEMS, Math.max(1, Math.floor(params.count) || 1))
  const types = params.contentTypes.map((t) => t.trim()).filter(Boolean)

  const unusedIdeas = await db.idea.findMany({ where: { status: "new" }, orderBy: { score: "desc" }, take: 60 })
  const activeTopics = await db.topic.findMany({ where: { active: true }, orderBy: { createdAt: "desc" }, take: 60 })

  const out: { ideaTitle: string; ideaAngle?: string; ideaId?: string }[] = []
  const used = new Set<string>()
  const push = (item: { ideaTitle: string; ideaAngle?: string; ideaId?: string }) => {
    if (item.ideaTitle && !used.has(item.ideaTitle)) {
      used.add(item.ideaTitle)
      out.push(item)
    }
  }

  if (types.length > 0) {
    for (let i = 0; i < n; i++) {
      const type = types[i % types.length]
      const hit = unusedIdeas.find((x) => !used.has(x.title) && (x.title.includes(type) || (x.angle || "").includes(type)))
      if (hit) push({ ideaTitle: hit.title, ideaAngle: hit.angle || undefined, ideaId: hit.id })
      else push({ ideaTitle: `${type}：最新动态与落地判断`, ideaAngle: type })
    }
  } else {
    for (const x of unusedIdeas) {
      if (out.length >= n) break
      push({ ideaTitle: x.title, ideaAngle: x.angle || undefined, ideaId: x.id })
    }
    for (const t of activeTopics) {
      if (out.length >= n) break
      push({ ideaTitle: t.name, ideaAngle: t.keywords ? `围绕 ${t.keywords}` : undefined })
    }
    const GENERIC = ["AI 大模型最新进展", "开源模型与算力", "端侧 AI 落地", "AI 应用变现", "开发者工具链"]
    let gi = 0
    while (out.length < n && gi < GENERIC.length) {
      const g = GENERIC[gi++]
      push({ ideaTitle: g, ideaAngle: g })
    }
  }

  return out.slice(0, n)
}

// ---------- 并发锁：进程内（快路径）+ SettingKV（跨进程/多实例双保险） ----------
let digestInflight = false
export function isDigestRunning(): boolean {
  return digestInflight
}

const DLOCK_KEY = "workflow:digest:inflight"
const DLOCK_TTL = 40 * 60 * 1000 // 40 分钟；超期视为崩溃残留，可被抢占
/** 抢跨进程锁：已有 fresh 锁返回 false（别的实例在跑）；否则写入并返回 true。
 *  说明：SQLite upsert 非条件写，两实例极端同时读空仍可能双写——但 digest 是每日低频，
 *  且 TTL 是主要防崩溃语义，窗口风险可接受（比"完全不锁"好很多）。 */
export async function acquireDigestLock(): Promise<boolean> {
  const existing = await db.settingKV.findUnique({ where: { key: DLOCK_KEY } })
  if (existing) {
    try {
      const rec = JSON.parse(existing.value) as { at?: number }
      if (typeof rec.at === "number" && Date.now() - rec.at < DLOCK_TTL) return false
    } catch {
      /* 解析失败视为可抢 */
    }
  }
  const val = JSON.stringify({ at: Date.now(), pid: process.pid })
  await db.settingKV.upsert({ where: { key: DLOCK_KEY }, create: { key: DLOCK_KEY, value: val }, update: { value: val } })
  return true
}
export async function releaseDigestLock(): Promise<void> {
  await db.settingKV.deleteMany({ where: { key: DLOCK_KEY } }).catch(() => {})
}

/**
 * 跑一次每日 digest：顺序生成 n 篇 → 门禁 → 自动发布。
 * 顺序（不并发）以避免把 LLM/生图共享配额打穿；遇 429 诚实早停。
 * 入口加 in-flight 锁：重复触发立即返回 alreadyRunning，不重复选题/不重复发布。
 */
export async function runDigestWorkflow(params: DigestWorkflowParams): Promise<DigestWorkflowResult> {
  // 进程内快路径 + 跨进程 SettingKV 锁（双保险，防多实例双跑 / 重复选题 / 重复发布 / 双配额）
  const earlyRunning = (msg: string): DigestWorkflowResult => ({
    ok: false,
    count: 0,
    requested: params.count,
    published: 0,
    gated: 0,
    failed: 0,
    alreadyRunning: true,
    stoppedEarly: msg,
    items: [],
  })
  if (digestInflight) return earlyRunning("已有 digest 在跑（本进程），请等当前这批复完")
  if (!(await acquireDigestLock())) return earlyRunning("已有 digest 在跑（跨进程锁），请等当前这批复完")
  digestInflight = true
  try {
    // 每日生成预算（跨触发/跨实例记账，保护共享 LLM/生图配额）：读 automation:config 的 dailyDigest.dayCap（0=不设）
    const today = new Date().toLocaleDateString("en-CA") // 本地 YYYY-MM-DD
    const dqKey = `workflow:digest:count:${today}`
    let cap = 15
    const cfgRow = await db.settingKV.findUnique({ where: { key: "automation:config" } }).catch(() => null)
    if (cfgRow) {
      try {
        const dc = (JSON.parse(cfgRow.value) as { dailyDigest?: { dayCap?: number } }).dailyDigest?.dayCap
        cap = typeof dc === "number" && dc >= 0 ? Math.floor(dc) : 15
      } catch {
        cap = 15
      }
    }
    const dayRow = await db.settingKV.findUnique({ where: { key: dqKey } })
    const generatedToday = dayRow ? Number((JSON.parse(dayRow.value) as { n?: number }).n) || 0 : 0
    if (cap > 0 && generatedToday >= cap) {
      return {
        ok: false,
        count: 0,
        requested: params.count,
        published: 0,
        gated: 0,
        failed: 0,
        stoppedEarly: `今日 digest 生成预算（${cap} 篇/日）已用完（今日已生成 ${generatedToday}），跨触发不再重复`,
        items: [],
      }
    }
    const wantN = Math.min(MAX_DIGEST_ITEMS, Math.max(1, Math.floor(params.count) || 1))
    const n = cap > 0 ? Math.min(wantN, cap - generatedToday) : wantN
    const topics = await pickDigestTopics({ ...params, count: n })
    const result: DigestWorkflowResult = {
      ok: true,
      count: topics.length,
      requested: n,
      published: 0,
      gated: 0,
      failed: 0,
      publishedByLevel: { draft: 0, paste: 0 },
      items: [],
    }
    if (topics.length < n) {
      result.shortfall = `选题池不足：要 ${n} 条只凑出 ${topics.length} 条（剩余靠 ${topics.length === 0 ? "通用方向" : "既有池"}兜底，建议补雷达话题/灵感）`
    }

    for (let i = 0; i < topics.length; i++) {
      const t = topics[i]
      let runId = ""
      try {
        runId = await createArticleRun({
          ideaTitle: t.ideaTitle,
          ideaAngle: t.ideaAngle,
          ideaId: t.ideaId,
          persona: params.persona,
          lengthTier: params.lengthTier,
          theme: params.theme,
        })
      } catch (e) {
        result.failed++
        result.items.push({ index: i, ideaTitle: t.ideaTitle, status: "failed", note: `建 run 失败：${(e as Error).message.slice(0, 120)}` })
        continue
      }

      // 顺序执行，完成后读终态
      await executeArticleRun(runId)
      const run = await db.agentRun.findUnique({ where: { id: runId } })
      if (!run || run.status === "error") {
        result.failed++
        result.items.push({ index: i, ideaTitle: t.ideaTitle, runId, status: "failed", note: run?.error ? `流水线失败：${run.error.slice(0, 120)}` : "run 未生成" })
        // 选题池回退：失败的 idea 回 new（不永久卡在 picked）
        if (t.ideaId) await db.idea.update({ where: { id: t.ideaId }, data: { status: "new" } }).catch(() => {})
        if (/429|配额|Too many/i.test(run?.error ?? "")) {
          result.stoppedEarly = `配额受限（429），已停止后续生成（已处理 ${i + 1}/${topics.length}，剩余 ${topics.length - i - 1} 未生成）`
          break
        }
        continue
      }

      if (!params.autoPublish) {
        result.items.push({ index: i, ideaTitle: t.ideaTitle, runId, status: "skipped", note: "未开启自动发布（成稿已入 run，可手动发布）" })
        continue
      }

      const gate = await evaluatePublishGate(runId)
      if (gate.blocked && params.gateOnBlock !== "force") {
        result.gated++
        result.items.push({ index: i, ideaTitle: t.ideaTitle, runId, status: "gated", note: `门禁拦：${gate.reasons.join("；")}（gateOnBlock=hold，留你审）` })
        continue
      }

      try {
        const outcome: PublishOutcome = await publishWechat(runId)
        result.published++
        if (outcome.level === 1) result.publishedByLevel!.draft++
        else result.publishedByLevel!.paste++
        const forceNote = params.gateOnBlock === "force" && gate.blocked ? `（强发，${gate.reasons.join("；")}）` : ""
        result.items.push({ index: i, ideaTitle: t.ideaTitle, runId, status: "published", note: `${outcome.levelName}：${outcome.reason.slice(0, 80)}${forceNote}` })
      } catch (e) {
        result.failed++
        result.items.push({ index: i, ideaTitle: t.ideaTitle, runId, status: "failed", note: `发布失败：${(e as Error).message.slice(0, 120)}` })
      }
    }

    // 记账：今日 digest 生成篇数 += 本批（跨触发/跨实例共享；遇 429 早停也按请求批保守计数，方向安全）
    await db.settingKV
      .upsert({
        where: { key: dqKey },
        create: { key: dqKey, value: JSON.stringify({ n: generatedToday + topics.length, at: Date.now() }) },
        update: { value: JSON.stringify({ n: generatedToday + topics.length, at: Date.now() }) },
      })
      .catch(() => {})
    result.ok = result.failed === 0 || result.published + result.gated > 0
    return result
  } finally {
    digestInflight = false
    await releaseDigestLock()
  }
}
