// ============================================================
// paths.ts —— 产物路径收敛（P0 修复：杜绝硬编码开发机绝对路径）
// 一律从仓库根 process.cwd() 派生；Next dev/start 的 cwd 即仓库根。
//   ASSET_DIR       = <root>/public/assets        （静态 /assets/ 出物根）
//   VIDEO_TMP_DIR   = <root>/.videotmp            （视频渲染临时目录）
//   ART_ENGINE_DIR  = <root>/public/engine/art-motion （art-engine 静态服务根）
// 任何“写到仓库外 /home/z/...”的路径都会让 Next 的 /assets/ 静态服务 404。
// ============================================================

import path from "path"

export const ASSET_DIR = path.join(process.cwd(), "public", "assets")
export const VIDEO_TMP_DIR = path.join(process.cwd(), ".videotmp")
export const ART_ENGINE_DIR = path.join(process.cwd(), "public", "engine", "art-motion")
