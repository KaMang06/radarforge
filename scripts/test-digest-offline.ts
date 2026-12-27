// ============================================================
// test-digest-offline.ts —— 发布门禁单一事实源离线自测（零 LLM / 零 DB）
// 覆盖 P1 修复：computePublishGate 纯函数（src/lib/publish/publish-gate.ts）
//   与 /api/runs/[id]/actions(action=publish) 共用 → 锁死判据一致性，防未来漂移。
// 运行：node --experimental-strip-types scripts/test-digest-offline.ts
// ============================================================

import { computePublishGate } from "../src/lib/publish/publish-gate.ts"
import { ASSET_DIR, VIDEO_TMP_DIR, ART_ENGINE_DIR } from "../src/lib/paths.ts"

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

// ---------- ① 无审稿记录 ----------
{
  const r = computePublishGate({ lastAverage: null })
  assert(r.blocked === true, "无审稿记录 → 拦截")
  assert(r.reasons.some((x) => x.includes("无审稿记录")), "拦截原因含「无审稿记录」")
}

// ---------- ② 末轮均分阈值 7.0 ----------
{
  assert(computePublishGate({ lastAverage: 6.5 }).blocked === true, "均分 6.5 < 7.0 → 拦")
  assert(computePublishGate({ lastAverage: 7.0 }).blocked === false, "均分 7.0（贴线）→ 不拦")
  assert(computePublishGate({ lastAverage: 7.2 }).blocked === false, "均分 7.2 → 不拦")
}

// ---------- ③ 原子断言 gateBlocked（缺省阈值 0.3 / 无据率缺省 0） ----------
{
  const r1 = computePublishGate({ lastAverage: 9, artifactsJson: JSON.stringify({ assertions: { gateBlocked: true } }) })
  assert(r1.blocked === true, "assertions.gateBlocked=true（缺 threshold/unsupportedRate）→ 拦")
  assert(r1.reasons.some((x) => x.includes("30%")), "缺省阈值落 30%（文案）", r1.reasons.join("；"))

  const r2 = computePublishGate({
    lastAverage: 9,
    artifactsJson: JSON.stringify({ assertions: { gateBlocked: false, unsupportedRate: 0.2, threshold: 0.3 } }),
  })
  assert(r2.blocked === false, "gateBlocked=false（无据率 20% ≤ 30%）→ 不拦")

  const r3 = computePublishGate({
    lastAverage: 9,
    artifactsJson: JSON.stringify({ assertions: { gateBlocked: true, unsupportedRate: 0.4, threshold: 0.3 } }),
  })
  assert(r3.blocked === true && r3.reasons.some((x) => x.includes("40%")), "gateBlocked=true（无据率 40%）→ 拦且文案带 40%")
}

// ---------- ④ 损坏 JSON 不抛、按无断言处理（审稿规则仍生效） ----------
{
  let threw = false
  let r
  try {
    r = computePublishGate({ lastAverage: null, artifactsJson: "{ not valid json" })
  } catch {
    threw = true
  }
  assert(!threw, "损坏 artifactsJson 不抛异常")
  assert(r.blocked === true && r.reasons.length === 1, "损坏 JSON 按无断言处理：仅「无审稿记录」一条", `reasons=${r.reasons.length}`)
  const ok = computePublishGate({ lastAverage: 8, artifactsJson: "%%%corrupt%%%" })
  assert(ok.blocked === false, "损坏 JSON + 均分 8（过线）→ 不拦")
}

// ---------- ⑤ 全过组合 ----------
{
  const r = computePublishGate({ lastAverage: 8.5, artifactsJson: JSON.stringify({ assertions: { gateBlocked: false, unsupportedRate: 0.1, threshold: 0.3 } }) })
  assert(r.blocked === false && r.reasons.length === 0, "全过（均分 8.5 + 无据率 10%）→ 放行、无原因")
}

// ---------- ⑥ 产物路径收敛（P0：不得落到仓库外 /home/z/...） ----------
{
  const underCwd = (p: string) => p.startsWith(process.cwd())
  assert(underCwd(ASSET_DIR) && ASSET_DIR.includes("public/assets"), "ASSET_DIR 在 cwd/public/assets 下", ASSET_DIR)
  assert(underCwd(VIDEO_TMP_DIR), "VIDEO_TMP_DIR 在 cwd 下", VIDEO_TMP_DIR)
  assert(underCwd(ART_ENGINE_DIR) && ART_ENGINE_DIR.includes("art-motion"), "ART_ENGINE_DIR 在 cwd/public/engine/art-motion", ART_ENGINE_DIR)
  assert([ASSET_DIR, VIDEO_TMP_DIR, ART_ENGINE_DIR].every((p) => !p.includes("/home/z")), "无任何产物路径含开发机 /home/z 绝对路径")
}

console.log(`━━━ 结果：${pass} 通过 / ${fail} 失败 ━━`)
process.exit(fail === 0 ? 0 : 1)
