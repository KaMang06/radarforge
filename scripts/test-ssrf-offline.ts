// ============================================================
// test-ssrf-offline.ts —— SSRF 守卫离线自测（纯函数，零网络）
// 运行：node --experimental-strip-types scripts/test-ssrf-offline.ts
// ============================================================

import { checkPublicUrl, assertPublicUrl } from "../src/lib/security/ssrf-guard.ts"

let pass = 0
let fail = 0
function assert(cond: boolean, name: string, extra = ""): void {
  if (cond) {
    pass++
    console.log(`  ✓ ${name}`)
  } else {
    fail++
    console.log(`  ✗ ${name}${extra ? `  → ${extra}` : ""}`)
  }
}
const ok = (u: string) => checkPublicUrl(u).ok
const bad = (u: string) => !checkPublicUrl(u).ok

// 公网放行
assert(ok("https://www.qbitai.com/feed"), "公网 https 放行")
assert(ok("http://8.8.8.8/"), "公网 IPv4 放行")
assert(ok("https://172.32.0.1/"), "172.32（不在 172.16/12 保留段）放行")
assert(ok("https://100.128.0.1/"), "100.64/10 CGNAT 之外放行")

// 内网 / 环回 / 云 metadata 拦截
assert(bad("http://127.0.0.1/x"), "127.0.0.1 环回拦截")
assert(bad("http://0.0.0.0/x"), "0.0.0.0 拦截")
assert(bad("http://10.0.0.5/x"), "10/8 拦截")
assert(bad("http://172.16.0.1/x"), "172.16/12 拦截")
assert(bad("http://192.168.1.1/x"), "192.168/16 拦截")
assert(bad("http://169.254.169.254/latest/meta-data/"), "云 metadata 169.254.169.254 拦截")
assert(bad("http://localhost:3000/api"), "localhost 拦截")
assert(bad("http://metadata.google.internal/"), "metadata.google.internal 拦截")
assert(bad("http://[::1]/"), "IPv6 环回 ::1 拦截")
assert(bad("file:///etc/passwd"), "非 http(s) 协议拦截")

// assertPublicUrl 语义
{
  let threw = false
  try {
    assertPublicUrl("http://169.254.169.254/")
  } catch {
    threw = true
  }
  assert(threw, "assertPublicUrl 对内网地址抛错")
  assert(assertPublicUrl("https://example.com/feed") === "https://example.com/feed", "assertPublicUrl 对公网地址原样返回")
}

console.log(`━━━ 结果：${pass} 通过 / ${fail} 失败 ━━`)
process.exit(fail === 0 ? 0 : 1)
