<div align="center">

<img src="docs/images/hero-banner.jpg" alt="Danbooru-Prompt V1.3 Hero Banner" width="100%" />

# 🎨 Danbooru-Prompt V1.3

### 现代化二次元 AI 绘画提示词编排、可视化角色立绘库与离线双引擎同步工作台

**零外部依赖 · 纯原生前端 · Rust WebAssembly 核心加速 · SQLite 离线全量推荐 · Node 22.13+ / Python 3 双引擎落盘 · 适配 WebUI / ComfyUI / Anima**

[![Version](https://img.shields.io/badge/Version-V1.3-6366F1.svg?style=flat-square)](update.md)
[![Node](https://img.shields.io/badge/Node.js-%3E%3D22.13%20SQLite-339933.svg?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Python](https://img.shields.io/badge/Python-%3E%3D3.8%20SQLite3-3776AB.svg?style=flat-square&logo=python&logoColor=white)](https://www.python.org/)
[![Danbooru Tags](https://img.shields.io/badge/精选标签-19%2C682%20(%2090%20子分类)-8A2BE2.svg?style=flat-square)](tags/)
[![Anime Characters](https://img.shields.io/badge/角色立绘库-2%2C322%20(100%25%20覆盖)-EC4899.svg?style=flat-square)](img/)
[![Offline SQLite](https://img.shields.io/badge/SQLite%20离线推荐-55K%20词%20%7C%2026K%20画师-00B4D8.svg?style=flat-square)](tags/_offline_db_/)
[![License](https://img.shields.io/badge/License-MIT-0EA5E9.svg?style=flat-square)](#-开源许可与致谢)

<p align="center">
  <a href="#-界面实机预览">实机预览</a> •
  <a href="#-核心规模与能力总览">数据规模</a> •
  <a href="#-v13-重点升级与修复">V1.3 更新</a> •
  <a href="#-离线智能推荐与画师推荐">智能与画师推荐</a> •
  <a href="#-随机抽卡引擎">抽卡</a> •
  <a href="#-词库分类架构">词库架构</a> •
  <a href="#-快速启动指南">快速启动</a> •
  <a href="#-开源许可与致谢">来源致谢</a>
</p>

</div>

---

## 🖼️ 界面实机预览

> 以下均为 **16:9** 分辨率下的本地实机运行截图，支持深色 / 浅色主题一键切换与 NSFW 一键隔离。

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/showcase-workspace-dark.png" alt="深色主工作台" width="100%" /><br />
      <sub><b>深色主工作台</b> · 9 大类 90 子分类、19,682 条分级标签与右侧编排栏</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/showcase-characters-light.png" alt="浅色角色立绘库" width="100%" /><br />
      <sub><b>浅色主题与角色库</b> · 2,322 名角色 100% 立绘覆盖，一行四卡展示</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/showcase-smart-rec.png" alt="智能关联推荐面板" width="100%" /><br />
      <sub><b>智能关联推荐面板</b> · 离线 SQLite NPMI 共现补全、角色与分组推荐</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/showcase-artist-rec.png" alt="画师风格推荐面板" width="100%" /><br />
      <sub><b>画师风格推荐面板</b> · 26,120 位画师多标签联合契合度实时排序</sub>
    </td>
  </tr>
</table>

---

## 🌟 核心规模与能力总览

| 模块 | 当前实测规模 | 核心能力 |
| :--- | :--- | :--- |
| **精选分类词库** | **9 大类 · 90 子分类 · 19,682 条** | 100% 中英对照与无重复校验，四级安全分级（🔵 16,944 / 🟡 1,545 / 🟠 862 / 🔴 331） |
| **离线 SQLite 推荐** | **55,028** 索引词 · **3,965,574** 共现边 · **26,120** 画师 · **90** 标签簇 | 借鉴 [SuzumiyaAkizuki](https://github.com/SuzumiyaAkizuki) 方案离线构建，Node 22.13+ / Python 3 毫秒级查询，静态模式自动降级 |
| **静态离线词典包** | **336,171** 全量词典 · **198,486** 别名 · **16,521** 兜底共现 · **20,142** 兜底画师 | Rust WebAssembly Flat-Arena 极速联想与官方别名自动纠偏，空闲按需加载，无后端也可直接使用 |
| **可视化角色库** | **2,322 名角色 · 48 个作品 IP**（100% 立绘覆盖） | 一行四卡展示，一键注入触发词与外观特征，支持拖拽换图与同步更名 |
| **图片逆向解析** | **PNG / JPEG / WebP 全链路元数据** | Rust WebAssembly 二进制解析 PNG `tEXt`/`iTXt`/`zTXt` 与 EXIF SubIFD，兼容 WebUI / ComfyUI / NovelAI / InvokeAI |
| **扩展库与双引擎** | **299 套预设 · 12 套模板 · 零依赖双引擎服务** | 实时原子幂等写盘、串行写锁、静态白名单防护、端口冲突自动重抽与 `profileId` 删档重置同步 |

---

## ✨ V1.3 重点升级与修复

- **⚡ 五大 Rust WebAssembly 零依赖核心与液态玻璃 UI 引擎**：全部采用 Rust Edition 2024、`#![deny(unsafe_code)]`、显式 OOM 防护、首次使用懒编译并无缝回退纯 JS——涵盖 33.6 万全量词典 Flat-Arena 极速检索（`dict-search-wasm`）、PNG/JPEG/WebP 全链路二进制元数据与同步 Inflate 解析（`img-meta-wasm`）、番茄 Gilbert 2D 图片混淆与 CRC32（`tomato-wasm`），以及参考 LeiBox 打造的液态玻璃下拉菜单物理/SDF 光学引擎（`glass-menu-wasm`）与斯涅尔折射液态玻璃开关引擎（`glass-switch-wasm`）。
- **🎨 全站液态玻璃视觉体系、像素日夜切换器与双键一致触感音效**：上线液态玻璃按钮底座（`materials/liquid-glass-button/`）、下拉菜单与右键菜单（`materials/liquid-glass-dropdown/`）、折射开关（`materials/liquid-glass-switch/`）、像素日夜主题切换器（`materials/pixel-toggle/`），以及支持鼠标左键与右键一致反馈的 48kHz PCM 零延迟交互音效引擎（`materials/sfx/`）。
- **🧭 侧边栏分区导出、批量栏精简、逆向识别框选与窄屏单行横滑**：NSFW 独立分隔并全量支持侧边栏右键导出；中间功能栏、顶部菜单栏、随机组合开关栏与批量选择栏（分级四合一玻璃下拉菜单）统一支持单行横向滑动，手机窄屏不杂乱换行；逆向识别支持单击/拖拽框选、双击修改未收录词释义，并彻底修复短字母与无关联别名误匹配以及图片解析应用误写入自定义的 Bug。
- **🚀 四级非阻塞首屏启动与用户数据一致性加固**：拆分 46MB 重型离线词库为空闲串行与按需加载，显著缩短首屏可交互时间；重构 `user-data.json` 生命周期与 `profileId` 重置检测机制，修复删除用户数据后残留 `localStorage` 回写污染问题，并将个人运行态文件移出 Git 跟踪。
- **🛠️ 双引擎幂等写盘与工程规范升级**：Node 与 Python 双服务及同步脚本统一采用内容变更对比写入（`writeJsonPrettyIfChanged`），新增 `.mp3` / `.wasm` MIME 映射与 `.gitattributes` 跨平台换行规则，升级 `启动.bat` 为直接探测原生 `node:sqlite` 可用性。

> 完整更新记录见 [update.md](update.md)，详细功能与操作技巧见 [help.md](help.md)。

---

## 🧠 离线智能推荐与画师推荐

<div align="center">
  <img src="docs/images/rec-architecture.jpg" alt="Danbooru-Prompt V1.3 离线双引擎推荐架构示意图" width="100%" />
</div>

### 原创来源与借鉴功能说明

本工作台的 **智能关联推荐** 与 **画师风格推荐** 两大核心能力，均借鉴自开源作者 **[SuzumiyaAkizuki](https://github.com/SuzumiyaAkizuki)** 及其代表项目 **[DanbooruSearchOnline](https://github.com/SuzumiyaAkizuki/DanbooruSearchOnline)**，特此致谢并明确标注来源与借鉴范围：

| 借鉴模块 | 原作者 / 参考项目 | 本项目落地实现与适配说明 |
| :--- | :--- | :--- |
| **智能关联推荐（共现补全）** | [SuzumiyaAkizuki](https://github.com/SuzumiyaAkizuki) / [DanbooruSearchOnline](https://github.com/SuzumiyaAkizuki/DanbooruSearchOnline) | 参考其基于 NPMI 的标签共现矩阵与标签分组（Groups）推荐思路，由 `script/build_offline_rec_db.py` 构建本地 `offline-rec.sqlite`（**54,834** 共现种子、**3,965,574** 条共现边、**90** 组关联标签簇），并在侧边栏实现多词叠加加权、分类筛选与一键加入工作台 |
| **画师风格推荐（Tag → Artist）** | [SuzumiyaAkizuki](https://github.com/SuzumiyaAkizuki) / [DanbooruSearchOnline](https://github.com/SuzumiyaAkizuki/DanbooruSearchOnline) | 参考其标签-画师共现统计与风格画像思路，离线索引 **26,120** 位画师档案与 **653,317** 条标签-画师映射边，支持最小共现阈值（`≥3` / `≥5` / `≥10`）、契合度百分比排序、代表高频词预览与 NSFW 过滤 |
| **双引擎本地化运行与零安装降级** | Danbooru-Prompt 本地工作台扩展 | 基于 Node.js 22.13+ 内置 `node:sqlite`（`js/offline-rec-engine.mjs`）与 Python 3 标准库 `sqlite3`（`script/offline_rec_engine.py`）实现零依赖本地查询；纯静态 HTML 模式自动无缝回退至增强版 JS 兜底库（16,521 共现种子 / 20,142 画师） |

---

## 🎲 防撕裂随机抽卡引擎

针对二次元 AI 绘图常见的画面逻辑冲突（裙装外叠长裤、多人词污染、角色外貌被随机词篡改、多画师混抽失真等），工作台内建 **三层防撕裂通道与四大快捷开关**：

<div align="center">
  <img src="docs/images/gacha-pipeline.jpg" alt="Danbooru-Prompt V1.3 防撕裂随机抽卡引擎示意图" width="100%" />
</div>

### 四大快捷开关说明

| 开关 | 默认状态 | 机制说明 | 推荐场景 |
| :--- | :---: | :--- | :--- |
| **含质量词** (`sw_quality`) | `ON` | 注入 `masterpiece, best quality, score_7` 等前缀并单选 1 个画风词 | 日常创作常驻开启 |
| **含画师** (`sw_artist`) | `OFF` | 严格单选 1 名画师（带 `@` 前缀），避免多画师混抽导致画面失真 | 探索画风灵感时开启 |
| **含角色** (`sw_char`) | `OFF` | 抽取动漫角色并自动屏蔽外貌与服装冲突通道，保留角色原生特征 | 同人角色盲盒抽卡 |
| **含nsfw** (`sw_nsfw`) | `OFF` | 屏蔽常规下装并按校准后的真实 `q`/`e` 通道抽取私密衣饰与氛围词 | 进阶创作按需开启 |

---

## 🔍 核心功能特性

### 1. 右侧已选提示词工作台
- **单击临时禁用**：左键单击标签文字区域即灰显划掉，输出与复制时自动排除，再次单击恢复。
- **双击精准定位**：双击标签最左侧区域，中间主视图自动展开对应分类（含自定义分类）、滚动定位并闪烁高亮。
- **悬停滚轮调权**：鼠标悬停在权重数字上滚动滚轮直接调节权重（默认 `±0.05`，按住 `Shift` 为 `±0.1`）。
- **自由拖拽与智能锁定**：按住 `⋮⋮` 拖拽调序；支持单词 `🔒` 锁定与角色整组折叠/全锁，仅剩锁定项或按住 `Shift` 点击清空可确认一键全清并支持 `Ctrl + Z` 撤回。
- **多语法与 MOSS 开关**：支持 `WebUI` `(tag:1.2)`、`NovelAI` `{tag}`/`[tag]`、`Anima` `(tag:1.2)` 一键切换，并提供 MOSS 中英混编开关。

### 2. 极速搜索与 33.6 万离线词典联想
- **多维度检索**：支持英文、中文释义、拼音及拼音首字母毫秒级检索 **19,682** 条精选标签与 **2,322** 名角色。
- **33.6 万词典 WASM 极速联想与别名纠偏**：由 Rust WebAssembly Flat-Arena 引擎加速检索，输入 2 字符起即时弹出联想菜单，支持 `↑`/`↓`/`Tab`/`Enter` 快捷补全，并基于 **198,486** 条 Danbooru 别名表自动规范化。

### 3. 2,322 名全高清立绘角色库
- **🎮 游戏类（16 作品 · 1,452 名）**：《舰队Collection》（343）、《蔚蓝档案》（160）、《明日方舟》（153）、《原神》（132）、《崩坏：星穹铁道》（109）、《火焰纹章》（97）、《东方Project》（95）、《鸣潮》（73）、《碧蓝航线》（73）、《公主连结》（48）等。
- **📺 番剧类（31 作品 · 815 名）**：《偶像大师》（257）、《赛马娘》（125）、《孤独摇滚》（79）、《Fate》（79）、《Love Live!》（50）、《BanG Dream!》（44）等。
- **🎤 VTuber 类（1 作品 · 55 名）**：hololive 主流成员。
- **一行四卡 + 拖拽换图**：全员 100% 配套立绘，支持本地图片拖拽上传至 `img/<大类>/<作品>/`，修改角色名或迁移分组时自动同步重命名立绘。

### 4. 图片元数据解析、AI 助手与批量暂存管理
- **全格式识图解析**：拖拽图片即可通过 Rust WebAssembly 二进制解析 PNG（`tEXt`/`iTXt`/`zTXt`）、JPEG / WebP EXIF（含 Exif SubIFD）、WebUI、ComfyUI、NovelAI 与 InvokeAI 参数并一键载入。
- **内置 AI 助手**：支持 OpenAI 兼容 API 直连，直接读取本地 19,682 条标签树与 2,322 名角色树辅助选词、扩写与视觉识图。
- **批量导入、库外词快捷入库与全库查重**：支持 Excel 粘贴多列映射、JSON 分类包识别、侧边栏库外提示词右键一键入库或批量送入暂存区，以及全库重复词一键清理。

### 5. 四级安全分级与一键隔离
- 🔵 `g: General`（16,944 条）· 🟡 `s: Sensitive`（1,545 条）· 🟠 `q: Questionable`（862 条）· 🔴 `e: Explicit`（331 条）。
- 顶部 NSFW 开关关闭时，网格列表、离线联想与智能/画师推荐均自动屏蔽 🟠/🔴 词条。

---

## 📂 词库分类架构

当前磁盘实测共收录 **9 大分类 · 90 个子分类 · 19,682 条精选标签**（无重复、全中英对照）：

| 大分类 | 目录路径 | 子分类数 | 标签数 | 覆盖核心内容 |
| :--- | :--- | :---: | :---: | :--- |
| 🎨 **画风与构图** | `tags/style_group/` | 7 | 3,444 | 画质与评分、画师风格、画风媒介、镜头视角、构图版式、光影氛围与背景 |
| 👤 **人物特征** | `tags/character_base/` | 23 | 2,589 | 基数性别、发色发型、瞳色五官、妆容与美甲、职业与身份、表情体型与亚人特征 |
| 👗 **服饰** | `tags/outfit_group/` | 22 | 5,011 | 上衣、外套大衣、制服套装、连体服、泳装、盔甲护具、帽子头盔、下装内衣鞋袜与穿搭状态 |
| 🏃 **动作** | `tags/action_group/` | 8 | 3,013 | 姿势、手势、持物操作、头部/嘴部/腿脚动作、日常双人互动与进阶亲密动作 |
| 💧 **体液** | `tags/body_state_group/` | 3 | 185 | 汗泪唾液与呼吸、伤痕与战斗血迹、特殊体液状态 |
| 🎒 **道具与生物** | `tags/props_group/` | 12 | 3,035 | 日常物品、食品、数码电子、乐器音频、植物花卉、餐具器皿、工具武器、载具与幻想生物 |
| 🏙️ **场景** | `tags/scene_group/` | 6 | 904 | 室内场所、家具与家居、城市人文建筑、自然风光、奇幻科幻与天气时间 |
| 🧩 **其他** | `tags/concept_meta_group/` | 6 | 1,372 | 元素特效、文字与符号打码、概念情境梗、节日活动与元数据媒介 |
| ⛔ **负面提示词** | `tags/negative/` | 3 | 129 | 人体与手部畸形、画质与画面瑕疵、水印文字与版式打码 |
| **全库总计** | — | **90** | **19,682** | **结构清晰 · 支持本地实时落盘与手工编辑 JSON 同步生效** |

---

## 🚀 快速启动指南

### 双启动模式对比

| 启动模式 | 启动方式 | 磁盘持久化与 SQLite 全量推荐 | 说明 |
| :--- | :--- | :---: | :--- |
| **🚀 本地服务模式（推荐）** | 双击 **`启动.bat`** | ✅ 完整支持 | 自动优先检测 **Node.js 22.13+**（内置 `node:sqlite`），旧版 Node 自动优先切换 **Python 3**（`sqlite3`），自动避让占用端口并实时写入磁盘 JSON |
| **🌐 纯静态离线模式** | 双击 **`danbooru_prompt.html`** | ⚡ JS 兜底推荐 / 可选目录直写 | 免装环境双击即开，自动使用增强版 JS 兜底推荐包；在 Chrome / Edge 中点击顶部状态徽标可授权目录直写 |

### 克隆与运行

```bash
git clone https://github.com/JohnKing1314/Danbooru-Prompt.git
cd Danbooru-Prompt
```

- **Windows 一键启动**：直接双击根目录下的 `启动.bat`（自动探测环境、避让占用端口并打开浏览器）。
- **命令行启动（Windows / macOS / Linux）**：

```bash
# 方式一：Node.js 零依赖主服务（推荐 Node >= 22.13 以启用原生 node:sqlite 全量引擎）
node tag-server.mjs

# 方式二：Python 3 零依赖全量服务（Python >= 3.8，内置 sqlite3 支持全量推荐引擎）
python script/tag_server.py

# 手动编辑 tags/、help.md 或 update.md 后重建所有离线加载器
python script/sync_loaders.py
```

### 🖱️ 浏览器防误触建议：关闭 Microsoft Edge 右键鼠标手势

工作台高频使用右键菜单操作标签与分类。如果您使用 **Microsoft Edge** 并开启了自带鼠标手势，按住右键左右拖动时会在屏幕中央显示手势标记并容易误触后退、刷新或关闭标签页。建议在 Edge 地址栏直接打开以下地址并关闭 **「启用鼠标手势」**：

```text
edge://settings/appearance/browserBehavior
```

<div align="center">
  <img src="docs/images/edge-disable-mouse-gestures.png" alt="Microsoft Edge 关闭右键鼠标手势指南" width="88%" />
</div>

> 如使用 360 / 百分 / Vivaldi / Opera 浏览器或 CrxMouse / SmartUp / Gesturefy 等鼠标手势扩展，请在对应设置中关闭手势，或将 `127.0.0.1` 与 `localhost` 加入排除名单。

---

## ⌨️ 常用快捷键

| 快捷键 | 功能说明 |
| :--- | :--- |
| `/` | 聚焦顶部全局搜索框 |
| `Ctrl + Enter` | 复制当前格式化提示词 |
| `Ctrl + Z` / `Ctrl + Y` | 撤销 / 重做编辑与清空操作 |
| `Ctrl + A` | 全选当前已展开小分类内的标签 |
| `Ctrl + I` | 反选当前视图标签 |
| `Ctrl + D` | 取消全部批量选中 |
| `Shift + 点击清空` | 弹出确认并解除全部锁定，强制清空当前列表 |
| `Esc` | 逐层关闭最顶层弹窗或浮层 |

---

## 📁 目录结构

```text
Danbooru-Prompt/
├── .gitattributes                 # 跨平台换行符与二进制文件规范配置
├── 启动.bat                       # Windows 一键启动器（原生 node:sqlite 探测 / Python 3 备选）
├── tag-server.mjs                 # Node.js 零依赖主同步服务（含白名单防护、写锁与幂等写盘）
├── danbooru_prompt.html           # 纯静态离线单页入口（V1.3）
├── README.md                      # 项目说明文档
├── help.md                        # 详细使用与操作指南（V1.3）
├── update.md                      # 最新版本更新日志（V1.3）
├── layout-order.json              # 分类展示排序配置
├── docs/images/                   # README 封面、架构示意图与 16:9 实机截图
├── js/                            # 前端核心、WASM 胶水包与 Node 推荐模块
│   ├── app.js                     # 核心交互、防撕裂抽卡、库外词入库、图片解析与推荐抽屉
│   ├── app-layout.js              # 模块化页面布局模板
│   ├── app-styles.css             # 主界面样式表
│   ├── ai.js                      # AI 助手工具链与词库检索
│   ├── app-shell.mjs              # Node 动态页面入口生成器
│   ├── offline-rec-engine.mjs     # Node 原生 node:sqlite 全量离线推荐引擎
│   ├── external-fs-engine.js      # 本地服务与浏览器目录双模持久化及分阶段加载引擎
│   ├── dict-search-wasm.js        # 33.6 万词典检索 Rust WebAssembly 内联加速模块
│   ├── img-meta-wasm.js           # PNG/JPEG/WebP 元数据解析 Rust WebAssembly 内联加速模块
│   ├── tomato-wasm.js             # Gilbert 2D 图片混淆与 CRC32 Rust WebAssembly 内联加速模块
│   ├── glass-menu-wasm.js         # 液态玻璃下拉菜单弹簧物理与 SDF 边框 Rust WASM 模块
│   └── glass-switch-wasm.js       # 液态玻璃开关斯涅尔折射与物理引擎 Rust WASM 模块
├── rust/                          # 五大 WebAssembly 核心与 UI 引擎 Rust 源码与验证脚本
│   ├── dict-search-wasm/          # 33.6 万全量离线词典 Flat-Arena 检索评分引擎
│   ├── img-meta-wasm/             # PNG/JPEG/WebP 二进制元数据与 Inflate 解析引擎
│   ├── tomato-wasm/               # Gilbert 2D 图片像素混淆与 PNG CRC32 引擎
│   ├── glass-menu-wasm/           # 液态玻璃下拉菜单耦合弹簧物理与 SDF 光学边框引擎
│   └── glass-switch-wasm/         # 液态玻璃开关解析斯涅尔折射与微色散渲染引擎
├── script/                        # Python 服务端与离线构建维护脚本
│   ├── tag_server.py              # Python 3 零依赖全量同步服务
│   ├── app_shell.py               # Python 动态页面入口生成器
│   ├── offline_rec_engine.py      # Python sqlite3 全量离线推荐引擎
│   ├── build_offline_rec_db.py    # 离线 SQLite 推荐库与静态兜底包构建脚本
│   ├── sync_loaders.py            # 磁盘全量扫描与离线 JS 加载器重建脚本
│   └── anima_tag_optimizer.py     # Anima 官方标签规范化脚本
├── tags/                          # 模块化分级词库、角色库与离线推荐库
│   ├── _characters_/              # 2,322 名角色数据与索引（games / anime / vtuber）
│   ├── _offline_db_/              # offline-rec.sqlite（95.28 MiB）、33.6 万词典与兜底包
│   ├── tags-loader.js             # 前端预编译离线词库加载器
│   └── index.json                 # 分类树总清单索引（9 大类 / 90 子分类）
├── img/                           # 2,322 名角色分层立绘库（img/<大类>/<作品>/）
├── libraries/                     # 统一扩展库（299 预设 / 12 模板 / 抽卡方案）
└── materials/                     # 深浅双色主题、液态玻璃组件、像素日夜开关与触感音效资源
    ├── liquid-glass-button/       # 阻尼弹簧物理与镜面高光液态玻璃按钮统一底座
    ├── liquid-glass-dropdown/     # 液态玻璃下拉菜单与右键菜单（stretch 连接颈 / 弹性胶囊）
    ├── liquid-glass-switch/       # 斯涅尔折射液态玻璃开关组件与降级渲染
    ├── pixel-toggle/              # WebGL2 / Canvas 2D 像素日夜主题切换器
    └── sfx/                       # 零延迟 48kHz PCM 左右键一致触感交互音效与构建脚本
```

---

## 📄 开源许可与致谢

- **开源协议**：本项目遵循 **MIT License** 开源许可协议。
- **特别致谢 — 智能关联推荐与画师风格推荐源头作者**：衷心感谢 **[SuzumiyaAkizuki](https://github.com/SuzumiyaAkizuki)** 及其开源项目 **[DanbooruSearchOnline](https://github.com/SuzumiyaAkizuki/DanbooruSearchOnline)**。本工作台的 **智能关联推荐（NPMI 共现补全与分组推荐）** 与 **画师风格推荐（标签-画师关联映射与画像排序）** 功能思路与离线数据构建均借鉴于该项目。
- **视觉交互致谢**：液态玻璃按钮、液态玻璃下拉菜单、液态玻璃开关与像素日夜主题开关设计灵感参考了 **LeiBox** 的开源组件（MIT）。
- **标签与别名规范**：参考 [Danbooru](https://danbooru.donmai.us/) 社区共识。
- **反馈与共建**：如有问题或建议欢迎提交 Issue / Pull Request，或联系 `813143570@qq.com`。
