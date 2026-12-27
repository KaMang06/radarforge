// ============================================================
// ssrf-guard.ts —— 服务端「用户可控 URL」抓取的内网/环回/云 metadata 封锁（纯函数、可离线测）
// 用于：RSS 源抓取（/api/sources feed URL）、技能安装（/api/skills/install URL）。
// 说明：基于 URL 字符串 host 同步判定；DNS 重绑定（公网域名解析到内网）不在本层，
//   需部署侧出口代理 / egress 白名单兜底（已记入 backlog）。
// 注意：MCP http 端点是用户自管的本地集成（常为 127.0.0.1），**故意不**走此严格守卫。
// ============================================================

export interface SsrfCheck {
  ok: boolean
  reason: string
  host?: string
}

const BLOCK_HOST_NAMES = new Set(["localhost", "metadata.google.internal", "metadata"])

function isPrivateIPv4(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!m) return false
  const o1 = Number(m[1])
  const o2 = Number(m[2])
  if (o1 === 0 || o1 === 127 || o1 === 255) return true
  if (o1 === 10) return true
  if (o1 === 172 && o2 >= 16 && o2 <= 31) return true
  if (o1 === 192 && o2 === 168) return true
  if (o1 === 169 && o2 === 254) return true // 含 169.254.169.254 云 metadata
  return false
}

function isPrivateIPv6(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "")
  if (h === "::" || h === "::1" || h === "") return true
  if (h.startsWith("fc") || h.startsWith("fd")) return true
  if (h.startsWith("fe8") || h.startsWith("fec")) return true
  return false
}

/** 判定一个 URL 是否可被服务端安全抓取（仅公网 http/https）。纯函数，零网络、零依赖。 */
export function checkPublicUrl(raw: string): SsrfCheck {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return { ok: false, reason: "URL 非法" }
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, host: u.host, reason: `仅允许 http/https（got ${u.protocol})` }
  }
  const host = u.hostname
  if (BLOCK_HOST_NAMES.has(host.toLowerCase())) return { ok: false, host, reason: "环回/云 metadata 主机名" }
  if (isPrivateIPv4(host)) return { ok: false, host, reason: "内网/保留 IPv4 段" }
  if (isPrivateIPv6(host)) return { ok: false, host, reason: "内网/保留 IPv6 段" }
  return { ok: true, host, reason: "" }
}

/** 断言版：URL 不安全即抛，调用方 catch 后转成错误信息。 */
export function assertPublicUrl(raw: string): string {
  const c = checkPublicUrl(raw)
  if (!c.ok) throw new Error(`SSRF 拦截：${c.reason}（${c.host ?? raw}）`)
  return raw
}
