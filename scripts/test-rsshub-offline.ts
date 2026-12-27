// ============================================================
// test-rsshub-offline.ts —— RSSHub 源类型纯函数离线自测（零 DB / 零网络）
// 运行：node --experimental-strip-types scripts/test-rsshub-offline.ts
// ============================================================

import { normalizeRsshubBase, rsshubFeedUrl, DEFAULT_RSSHUB_BASE } from "../src/lib/rsshub.ts"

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

assert(normalizeRsshubBase("") === DEFAULT_RSSHUB_BASE, "空 base → 公共默认")
assert(normalizeRsshubBase("not-a-url") === DEFAULT_RSSHUB_BASE, "非 http(s) → 回退默认")
assert(normalizeRsshubBase("http://127.0.0.1:1200/") === "http://127.0.0.1:1200", "去尾斜杠")
assert(normalizeRsshubBase("https://my.rsshub.example") === "https://my.rsshub.example", "保留自定义 base")

assert(rsshubFeedUrl("https://rsshub.app", "/weibo/user/123") === "https://rsshub.app/weibo/user/123", "带斜杠 route 直接拼")
assert(rsshubFeedUrl("https://rsshub.app", "weibo/user/123") === "https://rsshub.app/weibo/user/123", "不带斜杠自动补")
assert(rsshubFeedUrl("http://127.0.0.1:1200/", "/bilibili/user/1") === "http://127.0.0.1:1200/bilibili/user/1", "base 尾斜杠被归一")
assert(rsshubFeedUrl(undefined, "") === "", "空 route → 空串")

console.log(`━━━ 结果：${pass} 通过 / ${fail} 失败 ━━`)
process.exit(fail === 0 ? 0 : 1)
