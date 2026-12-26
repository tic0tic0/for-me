# 阅读（Reader）· Scripting 脚本

小鱼自用阅读器，运行在 iOS / iPadOS 的 [Scripting](https://scriptingapp.github.io/zh/guide/Quick%20Start) App 里，用 TypeScript + TSX（SwiftUI 包装）编写。

功能：101kks.com 榜单（无限下拉）/ 起点月票榜与畅销榜 / 站内搜索 / 收藏与最近阅读 / 目录 / 全屏沉浸正文（章末上拉下一章、章首下拉上一章）/ 全站繁转简 / 统一色与阅读背景自定义 / 阅读统计 / 备份数据导出导入。

## 安装

用 Scripting App 打开 `read-<版本号>.scripting` 导入即可。源码就是同目录的 `index.tsx` + `script.json`；仓库里只存源码，打包文件在本目录运行 `python3 package.py` 生成。

> 注意：Scripting 按脚本名区分 Storage。脚本名保持「阅读」不变，覆盖安装不会丢收藏 / 进度 / 统计。

历版更新日志见 [CHANGELOG.md](CHANGELOG.md)。
