# 影栖 YingQi

「影栖」——影有所栖：CMS、XPTV、影视仓三类源都安放在一个软件里。自制的 iPhone + Apple TV 播放软件，集成三类源：

- **CMS 源**：苹果CMS 采集接口，分类 / 搜索 / 选集 / 播放
- **XPTV JS 源**：内置 JavaScriptCore 引擎 + cheerio，跑 XPTV 订阅里的 JS 源
- **影视仓 / TVBox 仓**：自动拉多仓配置、定期刷新、去重；type 0/1 CMS 站和直播可用，
  type 3 Java 爬虫（csp_ jar）苹果跑不了，标灰展示不假装能播

另外：搜索聚合所有源、收藏、播放记录、直播 m3u。界面全中文。

软件是**空壳**，不内置任何源/仓地址，全部由用户在「设置」里导入，地址只存本机。

## 编译（不用 Mac）

GitHub Actions macOS 云编译出未签名 IPA（iPhone 版 + Apple TV 版），
见仓库根目录 `.github/workflows/build-yingqi.yml`（工程在 `app/` 目录）。本地工程用 XcodeGen 从 `project.yml` 生成。

## 装机（免费，不用开发者账号）

免费 Apple ID 签名，7 天过期自动续签，每台最多 3 个自制软件，建议用专用小号。
详细中文步骤见 `docs/装机说明.md`。

## 已知限制

- 播放只认 m3u8 / mp4，mkv / flv 等标明播不了
- TVBox 仓里的 Java 爬虫源标灰
- 免费签名 7 天续签，续签工具（AltStore / atvloadly）要保持能连上
