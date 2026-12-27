// ============================================================
// rsshub.ts —— RSSHub 源类型（纯函数，可离线测）
// 把 newsnook 目录里的 rsshub_route（如 /weibo/user/xxx）拼成可抓的 feed URL：<base><route>
// base 默认公共实例 https://rsshub.app（可换自托管；公共实例限频/不稳，自托管更稳）。
// 不引 newsnook 的 AGPL 代码，radarforge 自己实现。
// ============================================================

export const DEFAULT_RSSHUB_BASE = "https://rsshub.app"

/** 归一化 base：非 http(s) 回退默认；去尾部斜杠。纯函数。 */
export function normalizeRsshubBase(base?: string): string {
  const b = (base || "").trim()
  if (!/^https?:\/\//i.test(b)) return DEFAULT_RSSHUB_BASE
  return b.endsWith("/") ? b.slice(0, -1) : b
}

/** 把 RSSHub 路由拼成 feed URL：`<base><route>`；route 为空返回 ""。纯函数。 */
export function rsshubFeedUrl(base: string | undefined, route: string): string {
  const b = normalizeRsshubBase(base)
  const r = (route || "").trim()
  if (!r) return ""
  return r.startsWith("/") ? `${b}${r}` : `${b}/${r}`
}
