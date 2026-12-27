# NOTICE —— data/newsnook-sources.json 数据来源与许可证

- 源目录数据（feed URL + 名 + 分类等**数据事实**）取自开源新闻客户端 NewsNook（frankt-dev/newsnook，
  `data/rss-catalog/upstream.json`，38,957 条）的公开 RSS 目录，并经本仓筛出「资讯相关·直连」子集。
- **仅取其公开数据事实（URL/名/分类），未引入 NewsNook 的任何 AGPL 源代码**；本仓（RadarForge）代码保持
  **MIT**，`src/lib/rsshub.ts` 的 RSSHub 拼装为自研实现。
- 若后续把 NewsNook 的**代码**（而不仅是这份数据）并入本仓或对外提供网络服务，须评估其 **AGPL-3.0**
  传染性并履行相应开源义务——当前**未**做此合并。
- 生成脚本：`scripts/tmp/` 一次性（`/tmp/gen-newsources.py`、`/tmp/gen-rsshub.py` 读 `/tmp/newsnook`）。
