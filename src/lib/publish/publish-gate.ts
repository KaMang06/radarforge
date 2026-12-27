// ============================================================
// publish-gate.ts —— 发布门禁判据（单一事实源）
// 纯函数、零依赖 → 可离线测试（node --experimental-strip-types 能直接 import）。
// 被 src/lib/workflows.ts（每日 digest）与 /api/runs/[id]/actions(action=publish)
// 共用，避免两份并行实现漂移（P1 修复）。
// 判据：① 无审稿记录  ② 末轮审稿均分 < 7.0  ③ 原子断言 gateBlocked（缺省阈值 0.3、无据率缺省 0）
// ============================================================

export interface PublishGateInput {
  /** agentRun.artifacts JSON 原文（可空/损坏；损坏按无断言处理，审稿规则仍生效） */
  artifactsJson?: string | null
  /** 末轮审稿均分；null = 无审稿记录 */
  lastAverage: number | null
}

export interface PublishGateResult {
  blocked: boolean
  reasons: string[]
}

export function computePublishGate(input: PublishGateInput): PublishGateResult {
  let artifacts: Record<string, unknown> = {}
  if (input.artifactsJson) {
    try {
      artifacts = JSON.parse(input.artifactsJson) as Record<string, unknown>
    } catch {
      artifacts = {}
    }
  }
  const assertions = (artifacts.assertions ?? null) as
    | { gateBlocked?: boolean; unsupportedRate?: number; total?: number; threshold?: number }
    | null
  const reasons: string[] = []
  if (input.lastAverage === null) reasons.push("无审稿记录（流水线不完整）")
  if (input.lastAverage !== null && input.lastAverage < 7.0) reasons.push(`审稿均分 ${input.lastAverage} < 7.0`)
  if (assertions?.gateBlocked) {
    reasons.push(
      `原子断言无据率 ${(Number(assertions.unsupportedRate ?? 0) * 100).toFixed(0)}% > ${(Number(assertions.threshold ?? 0.3) * 100).toFixed(0)}%`,
    )
  }
  return { blocked: reasons.length > 0, reasons }
}
