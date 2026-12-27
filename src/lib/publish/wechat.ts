// ============================================================
// wechat.ts —— 三级降级发布链路
// Level 1: 草稿箱 API（需认证服务号 + WECHAT_APP_ID/SECRET）
// Level 2: 粘贴加固 HTML（默认路径——复制进公众号编辑器不掉样式）
// Level 3: 长图导出（预留）
// 每次发布 PublishRecord 留痕，降级原因诚实记录
// ============================================================

import { db } from "@/lib/db"
import path from "path"

export interface PublishOutcome {
  level: number
  levelName: string
  reason: string
  html: string
  htmlLength: number
  externalUrl: string
  instruction: string // 用户操作指引
}

interface WechatDraftResponse {
  media_id?: string
  errmsg?: string
  errcode?: number
}

/** 上传本地封面为微信永久素材（add_material），返回 media_id；失败返回 null。 */
async function uploadWechatCover(absPath: string, token: string): Promise<string | null> {
  const { readFile } = await import("node:fs/promises")
  const buf = await readFile(absPath)
  const fd = new FormData()
  fd.append("media", new Blob([buf], { type: "image/png" }), absPath.split("/").pop() ?? "cover.png")
  const up = await fetch(
    `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${token}&type=image`,
    { method: "POST", body: fd, signal: AbortSignal.timeout(15000) },
  )
  const uj = (await up.json()) as { media_id?: string; errmsg?: string }
  return uj.media_id ?? null
}

/** Level 1: 微信草稿箱 API（token → 上传封面素材 → 推草稿；无封面则必被拒，诚实降级） */
async function tryWechatDraft(title: string, html: string, coverAbsPath: string): Promise<WechatDraftResponse | null> {
  const appId = process.env.WECHAT_APP_ID
  const secret = process.env.WECHAT_APP_SECRET
  if (!appId || !secret) return null
  try {
    // 1) access_token（WeChat 协议：appid+secret 走 query，https 加密，无法/不必改）
    const tokenRes = await fetch(
      `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${appId}&secret=${secret}`,
      { signal: AbortSignal.timeout(8000) },
    )
    const tokenJson = (await tokenRes.json()) as { access_token?: string; errmsg?: string }
    if (!tokenJson.access_token) return tokenJson
    // 2) 上传封面素材（草稿必须有 thumb_media_id；无封面 → 诚实降级）
    if (!coverAbsPath) return { errcode: -3, errmsg: "无封面图（草稿箱需封面素材）" }
    const mediaId = await uploadWechatCover(coverAbsPath, tokenJson.access_token)
    if (!mediaId) return { errcode: -2, errmsg: "封面素材上传失败（add_material 无 media_id）" }
    // 3) 草稿箱
    const draftRes = await fetch(
      `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${tokenJson.access_token}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          articles: [
            {
              title,
              author: "AI 资讯雷达",
              content: html,
              thumb_media_id: mediaId,
              need_open_comment: 1,
            },
          ],
        }),
        signal: AbortSignal.timeout(10000),
      },
    )
    return (await draftRes.json()) as WechatDraftResponse
  } catch (e) {
    return { errcode: -1, errmsg: (e as Error).message }
  }
}

export async function publishWechat(runId: string): Promise<PublishOutcome> {
  const article = await db.article.findFirst({ where: { runId }, orderBy: { version: "desc" } })
  if (!article || !article.formatted) {
    throw new Error("没有可发布的成稿（排版步骤未完成）")
  }
  const cover = await db.asset.findFirst({ where: { runId, role: "cover", path: { not: "" } } })
  // asset.path = /assets/xxx（静态 URL）→ 磁盘 <cwd>/public/assets/xxx（素材上传要读本地文件）
  const coverAbsPath = cover?.path ? path.join(process.cwd(), "public", cover.path.replace(/^\//, "")) : ""

  // Level 1: 草稿箱 API（token → 上传封面素材 → 推草稿）
  const draft = await tryWechatDraft(article.title, article.formatted, coverAbsPath)
  if (draft?.media_id) {
    const outcome: PublishOutcome = {
      level: 1,
      levelName: "草稿箱 API",
      reason: "服务号已授权，草稿已推送",
      html: article.formatted,
      htmlLength: article.formatted.length,
      externalUrl: `wechat:draft/${draft.media_id}`,
      instruction: "已推送至公众号草稿箱，请在公众号后台「草稿箱」查看并群发。",
    }
    await db.publishRecord.create({
      data: {
        runId, platform: "wechat", level: 1, levelName: outcome.levelName,
        reason: outcome.reason, externalUrl: outcome.externalUrl, htmlLength: outcome.htmlLength,
      },
    })
    return outcome
  }

  // Level 2: 粘贴加固（默认路径）
  const missing = !process.env.WECHAT_APP_ID || !process.env.WECHAT_APP_SECRET
  const reason = missing
    ? "未配置 WECHAT_APP_ID/SECRET（需认证服务号，个人订阅号不可用）→ 降级为粘贴加固"
    : `草稿箱 API 调用失败（${draft?.errmsg ?? "未知错误"}）→ 降级为粘贴加固`
  const outcome: PublishOutcome = {
    level: 2,
    levelName: "粘贴加固 HTML",
    reason,
    html: article.formatted,
    htmlLength: article.formatted.length,
    externalUrl: "",
    instruction: "复制下方 HTML 渲染结果（用预览区「复制」按钮），粘贴进公众号编辑器即可保留全部样式。",
  }
  await db.publishRecord.create({
    data: {
      runId, platform: "wechat", level: 2, levelName: outcome.levelName,
      reason: outcome.reason, htmlLength: outcome.htmlLength,
    },
  })
  return outcome
}
