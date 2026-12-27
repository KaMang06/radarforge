// ============================================================
// auth.ts —— /api/* 共享 token 鉴权（fail-open）
// 未配置 RADARFORGE_TOKEN → 放行（保持本机单用户现状，不锁死自己）；
// 配置后，受保护端点需 `Authorization: Bearer <token>` 或 `X-Radar-Token`。
// 用途：收口「无鉴权 + 0.0.0.0 暴露」的 RCE/密钥导出面（sec-review P0 根因缓解）。
// 完全关闭 RCE 仍需部署侧绑定 127.0.0.1（见 docs/daily-digest-cron.md / README 部署节）。
// ============================================================

import { timingSafeEqual } from "node:crypto"
import { NextResponse } from "next/server"

/**
 * 返回 401 响应（需拦截）或 null（放行）。未配置 token 时恒放行（fail-open）。
 * @param req 请求（读 Authorization / X-Radar-Token 头）
 */
export async function requireAppAuth(req: Request): Promise<NextResponse | null> {
  const token = process.env.RADARFORGE_TOKEN ?? ""
  if (!token) return null // fail-open：未配置 → 维持本机开放现状
  const provided = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? req.headers.get("x-radar-token") ?? ""
  if (provided.length === token.length && provided.length > 0 && timingSafeEqual(Buffer.from(provided, "utf8"), Buffer.from(token, "utf8"))) {
    return null
  }
  return NextResponse.json(
    { error: "未授权：设置 RADARFORGE_TOKEN 后需带 Authorization: Bearer <token> 或 X-Radar-Token" },
    { status: 401 },
  )
}
