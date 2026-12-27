# 每日 digest 的「真·自动」触发（外部 cron）

RadarForge 应用进程**不保证常驻**（沙箱铁律），所以「每天自动」走的是
`src/lib/automation.ts` 既有的「配置 + 到期补跑」模型：由外部定时器去打
`/api/automation` 的 `tick` 端点，到期任务（含新增的 `dailyDigest`）被补跑一次。

## 前置

1. 配置一次 digest 参数（可走 UI 自动化面板，或）：

   ```sh
   curl -X POST "$RF/api/automation" -H 'content-type: application/json' -d '{
     "action":"save",
     "config":{"dailyDigest":{"enabled":true,"time":"09:30","count":5,"contentTypes":["AI 大模型"],"autoPublish":true,"gateOnBlock":"hold"}}
   }'
   ```

   - `count`：每天生成条数（1..10，多选预设传 3/5/8）。
   - `contentTypes`：指定类型/领域；留空 `[]` = AI 自主选题。
   - `gateOnBlock`：`hold`=被门禁拦的留你审（默认）/ `force`=拦了也强发。
   - `autoPublish`：生成后是否自动发微信。

2. 配好出图通道（否则 9 步流水线的「配图/封面」降级留痕）：
   填 `image.baseUrl+apiKey`（自定义 OpenAI 兼容生图端点），或 `agnes.enabled=true` 灌一个池账号。

3. 配好发布（否则自动发布降级为「复制加固 HTML」手动粘贴）：
   认证服务号才填 `WECHAT_APP_ID` / `WECHAT_APP_SECRET`（推到**草稿箱**）；订阅号不填，走粘贴加固。

## 定时器（三选一，`$RF` 为你的 RadarForge 服务地址，如 `http://localhost:3000`）

- **crontab**（每天 09:25 补跑 09:30 窗口）：

  ```
  25 9 * * * curl -s -X POST "$RF/api/automation" -H 'content-type: application/json' -d '{"action":"tick"}' >> /var/log/radarforge-digest.log 2>&1
  ```

- **systemd timer**（常驻环境最稳）：

  ```ini
  # /etc/systemd/system/rf-digest.service
  [Service]
  Type=oneshot
  ExecStart=/usr/bin/curl -s -X POST http://localhost:3000/api/automation -H 'content-type: application/json' -d '{"action":"tick"}'

  # /etc/systemd/system/rf-digest.timer
  [Timer]
  OnCalendar=*-*-* 09:25:00
  Persistent=true
  [Install]
  WantedBy=timers.target
  ```

- **macOS launchd**：`StartCalendarInterval` 设 `Hour=9, Minute=25`，`ProgramArguments` 用上面那条 `curl ... tick`。

## 说明

- `tick` 是幂等补跑：错过的窗口只补一次，不追历史；当天已跑过则跳过（见 `automation.ts` 的 `isDailyDue`）。
- 没接定时器也能用：任意时刻**打开页面**会自动 fire-and-forget 一次 `tick`，到期的 digest 会被补跑。
- 手动一次性触发（不依赖定时器）：`POST /api/workflows`（见 `src/app/api/workflows/route.ts`）。
- 配额：digest 顺序生成 n 篇（每篇走 9 步 LLM+生图），白天跑批警惕 429；命中即诚实早停，已完成部分照常发布。
