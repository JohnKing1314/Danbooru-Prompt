<div align="center">

<img src="docs/images/hero-banner.jpg" alt="Danbooru-Prompt V1.2 Hero Banner" width="100%" />

# 🎨 Danbooru-Prompt V1.2

### 现代化二次元 AI 绘画提示词编排、可视化角色立绘库与离线双引擎同步工作台

**零外部依赖 · 纯原生前端 · SQLite 离线全量推荐 · Node 22.5+ / Python 3 双引擎落盘 · 适配 WebUI / NovelAI / ComfyUI / Anima**

[![Version](https://img.shields.io/badge/Version-V1.2-6366F1.svg?style=flat-square)](update.md)
[![Node](https://img.shields.io/badge/Node.js-%3E%3D22.5%20SQLite-339933.svg?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Python](https://img.shields.io/badge/Python-%3E%3D3.8%20SQLite3-3776AB.svg?style=flat-square&logo=python&logoColor=white)](https://www.python.org/)
[![Danbooru Tags](https://img.shields.io/badge/精选标签-19%2C681%20(%2090%20子分类)-8A2BE2.svg?style=flat-square)](tags/)
[![Anime Characters](https://img.shields.io/badge/角色立绘库-2%2C322%20(100%25%20覆盖)-EC4899.svg?style=flat-square)](img/)
[![Offline SQLite](https://img.shields.io/badge/SQLite%20离线推荐-55K%20词%20%7C%2026K%20画师-00B4D8.svg?style=flat-square)](tags/_offline_db_/)
[![License](https://img.shields.io/badge/License-MIT-0EA5E9.svg?style=flat-square)](#-开源许可与致谢)

<p align="center">
  <a href="#-界面实机预览">实机预览</a> •
  <a href="#-核心规模与能力总览">数据规模</a> •
  <a href="#-v12-重点升级与修复">V1.2 更新</a> •
  <a href="#-离线智能推荐与画师推荐">智能与画师推荐</a> •
  <a href="#-防撕裂随机抽卡引擎">防撕裂抽卡</a> •
  <a href="#-词库分类架构">词库架构</a> •
  <a href="#-快速启动指南">快速启动</a> •
  <a href="#-开源许可与致谢">来源致谢</a>
</p>

</div>

---

## 🖼️ 界面实机预览

> 以下均为 **16:9** 分辨率下的本地实机运行截图，支持深色 / 浅色双毛玻璃主题一键切换与 NSFW 一键隔离。

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/preview-workspace.png" alt="深色毛玻璃主工作台" width="100%" /><br />
      <sub><b>深色毛玻璃主工作台</b> · 9 大类 90 子分类、19,681 条分级标签与右侧编排栏</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/preview-characters.png" alt="浅色毛玻璃角色立绘库" width="100%" /><br />
      <sub><b>浅色毛玻璃主题与角色库</b> · 2,322 名角色 100% 立绘覆盖，一行四卡展示</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/preview-smart-rec.png" alt="智能关联推荐面板" width="100%" /><br />
      <sub><b>V1.2 智能关联推荐面板</b> · 离线 SQLite NPMI 共现补全、角色与分组推荐</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/preview-artist-rec.png" alt="画师风格推荐面板" width="100%" /><br />
      <sub><b>V1.2 画师风格推荐面板</b> · 26,120 位画师多标签联合契合度实时排序</sub>
    </td>
  </tr>
</table>

---

## 🌟 核心规模与能力总览

| 模块 | 当前实测规模 | 核心能力 |
| :--- | :--- | :--- |
| **精选分类词库** | **9 大类 · 90 子分类 · 19,681 条** | 100% 中英对照与无重复校验，四级安全分级（🔵 16,944 / 🟡 1,545 / 🟠 861 / 🔴 331） |
| **离线 SQLite 推荐** | **55,028** 索引词 · **3,965,574** 共现边 · **26,120** 画师 · **90** 标签簇 | 借鉴 [SuzumiyaAkizuki](https://github.com/SuzumiyaAkizuki) 方案离线构建，Node 22.5+ / Python 3 毫秒级查询，静态模式自动降级 |
| **静态离线词典包** | **336,171** 全量词典 · **198,486** 别名 · **16,521** 兜底共现 · **20,142** 兜底画师 | 拼音 / 首字母 / 中英极速联想与官方别名自动纠偏，无后端也可直接使用 |
| **可视化角色库** | **2,322 名角色 · 48 个作品 IP**（100% 立绘覆盖） | 一行四卡展示，一键注入触发词与外观特征，支持拖拽换图与同步更名 |
| **图片逆向解析** | **PNG / JPEG / WebP 全链路元数据** | 支持 PNG `tEXt`/`iTXt`/`zTXt` 与 Exif SubIFD 解析，兼容 WebUI / ComfyUI / NovelAI / InvokeAI |
| **扩展库与双引擎** | **299 套预设 · 12 套模板 · 零依赖双引擎服务** | 实时原子写盘、串行写锁、静态白名单安全防护、端口冲突自动重抽与浏览器目录直写 |

---

## ✨ V1.2 重点升级与修复

- **🧠 离线智能关联推荐与画师风格推荐引擎**：上线本地 SQLite 全量推荐数据库（`offline-rec.sqlite`，95.28 MiB）与 Node 22.5+ / Python 3 双引擎，侧边栏支持多标签 NPMI 共现补全、标签组推荐与 26,120 位画师契合度推荐；推荐思路与底层数据构建借鉴 [SuzumiyaAkizuki](https://github.com/SuzumiyaAkizuki) 的 [DanbooruSearchOnline](https://github.com/SuzumiyaAkizuki/DanbooruSearchOnline)。
- **📂 新增与细化 14 个子分类**：词库由 76 子分类扩充重组至 **90 子分类 · 19,681 条**，新增画质与评分、妆容与美甲、盔甲与护具、帽子与头盔、外套与大衣、泳装、制服与套装、数码与电子、乐器与音频、植物与花卉、餐具与器皿、家具与家居等细分目录，并将负面提示词拆分为人体畸形、画质瑕疵与水印文字 3 个子类。
- **🔒 修复侧边栏锁定 Tag 无法正常清除 Bug**：修复仅剩锁定标签或锁定角色时点击清空无反应的问题，支持无未锁定项时或按住 `Shift` 弹窗确认后一键解除锁定并强制清空（支持 `Ctrl + Z` 撤回）；同步修复多角色共享标签的锁定归属冲突。
- **🖼️ 修复图片解析预览图显示异常**：修复图片元数据解析弹窗上传、切换或清空图片时预览图不显示及旧图残留问题，完善对象 URL 释放与状态重置。
- **🚀 修复启动器端口占用冲突 Bug**：修复首选端口被占用时重试绑定触发重复监听或重复弹出浏览器的问题，改为单次监听、原子写入 `js/server-port.js` 并增加打开守护；升级 `启动.bat` 自动优先选择 Node.js 22.5+ 或 Python 3 以启用完整 SQLite 引擎。
- **🛡️ 代码优化、安全漏洞修复与细节打磨**：为双引擎服务端新增静态目录白名单、敏感扩展名拦截（禁止直接下载 `.sqlite`/`.mjs`/`.py`/`.bat`）与串行写锁；精简毛玻璃材质文件结构提升流畅度，并修复多项界面与状态边界小 Bug。

> 完整更新记录见 [update.md](update.md)，详细功能与操作技巧见 [help.md](help.md)。

---

## 🧠 离线智能推荐与画师推荐

<div align="center">
  <img src="docs/images/rec-architecture.jpg" alt="Danbooru-Prompt V1.2 离线双引擎推荐架构示意图" width="100%" />
</div>

### 原创来源与借鉴功能说明

本工作台 V1.2 的 **智能关联推荐** 与 **画师风格推荐** 两大核心能力，均借鉴自开源作者 **[SuzumiyaAkizuki](https://github.com/SuzumiyaAkizuki)** 及其代表项目 **[DanbooruSearchOnline](https://github.com/SuzumiyaAkizuki/DanbooruSearchOnline)**，特此致谢并明确标注来源与借鉴范围：

| 借鉴模块 | 原作者 / 参考项目 | 本项目 V1.2 落地实现与适配说明 |
| :--- | :--- | :--- |
| **智能关联推荐（共现补全）** | [SuzumiyaAkizuki](https://github.com/SuzumiyaAkizuki) / [DanbooruSearchOnline](https://github.com/SuzumiyaAkizuki/DanbooruSearchOnline) | 参考其基于 NPMI 的标签共现矩阵与标签分组（Groups）推荐思路，由 `script/build_offline_rec_db.py` 构建本地 `offline-rec.sqlite`（**54,834** 共现种子、**3,965,574** 条共现边、**90** 组关联标签簇），并在侧边栏实现多词叠加加权、分类筛选与一键加入工作台 |
| **画师风格推荐（Tag → Artist）** | [SuzumiyaAkizuki](https://github.com/SuzumiyaAkizuki) / [DanbooruSearchOnline](https://github.com/SuzumiyaAkizuki/DanbooruSearchOnline) | 参考其标签-画师共现统计与风格画像思路，离线索引 **26,120** 位画师档案与 **653,317** 条标签-画师映射边，支持最小共现阈值（`≥3` / `≥5` / `≥10`）、契合度百分比排序、代表高频词预览与 NSFW 过滤 |
| **双引擎本地化运行与零安装降级** | Danbooru-Prompt 本地工作台扩展 | 基于 Node.js 22.5+ 内置 `node:sqlite`（`js/offline-rec-engine.mjs`）与 Python 3 标准库 `sqlite3`（`script/offline_rec_engine.py`）实现零依赖本地查询；纯静态 HTML 模式自动无缝回退至增强版 JS 兜底库（16,521 共现种子 / 20,142 画师） |

---

## 🎲 防撕裂随机抽卡引擎

针对二次元 AI 绘图常见的画面逻辑冲突（裙装外叠长裤、多人词污染、角色外貌被随机词篡改、多画师混抽失真等），工作台内建 **三层防撕裂通道与四大快捷开关**：

<div align="center">
  <img src="docs/images/gacha-pipeline.jpg" alt="Danbooru-Prompt V1.2 防撕裂随机抽卡引擎示意图" width="100%" />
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
- **多维度检索**：支持英文、中文释义、拼音及拼音首字母毫秒级检索 **19,681** 条精选标签与 **2,322** 名角色。
- **33.6 万词典联想与别名纠偏**：输入 2 字符起即时弹出联想菜单，支持 `↑`/`↓`/`Tab`/`Enter` 快捷补全，并基于 **198,486** 条 Danbooru 别名表自动规范化。

### 3. 2,322 名全高清立绘角色库
- **🎮 游戏类（16 作品 · 1,452 名）**：《舰队Collection》（343）、《蔚蓝档案》（160）、《明日方舟》（153）、《原神》（132）、《崩坏：星穹铁道》（109）、《火焰纹章》（97）、《东方Project》（95）、《鸣潮》（73）、《碧蓝航线》（73）、《公主连结》（48）等。
- **📺 番剧类（31 作品 · 815 名）**：《偶像大师》（257）、《赛马娘》（125）、《孤独摇滚》（79）、《Fate》（79）、《Love Live!》（50）、《BanG Dream!》（44）等。
- **🎤 VTuber 类（1 作品 · 55 名）**：hololive 主流成员。
- **一行四卡 + 拖拽换图**：全员 100% 配套立绘，支持本地图片拖拽上传至 `img/<大类>/<作品>/`，修改角色名或迁移分组时自动同步重命名立绘。

### 4. 图片元数据解析、AI 助手与批量暂存管理
- **全格式识图解析**：拖拽图片即可解析 PNG（`tEXt`/`iTXt`/`zTXt`）、JPEG / WebP EXIF（含 Exif SubIFD）、WebUI、ComfyUI、NovelAI 与 InvokeAI 参数并一键载入，V1.2 已修复预览图显示与重置异常。
- **内置 AI 助手**：支持 OpenAI 兼容 API 直连，直接读取本地 19,681 条标签树与 2,322 名角色树辅助选词、扩写与视觉识图。
- **批量导入、暂存库与全库查重**：支持 Excel 粘贴多列映射、JSON 分类包识别、暂存库框选批量入库以及全库重复词一键清理。

### 5. 四级安全分级与一键隔离
- 🔵 `g: General`（16,944 条）· 🟡 `s: Sensitive`（1,545 条）· 🟠 `q: Questionable`（861 条）· 🔴 `e: Explicit`（331 条）。
- 顶部 NSFW 开关关闭时，网格列表、离线联想与智能/画师推荐均自动屏蔽 🟠/🔴 词条。

---

## 📂 词库分类架构

当前磁盘实测共收录 **9 大分类 · 90 个子分类 · 19,681 条精选标签**（无重复、全中英对照）：

| 大分类 | 目录路径 | 子分类数 | 标签数 | 覆盖核心内容（含 V1.2 新增分类） |
| :--- | :--- | :---: | :---: | :--- |
| 🎨 **画风与构图** | `tags/style_group/` | 7 | 3,444 | 画质与评分（新增）、画师风格、画风媒介、镜头视角、构图版式、光影氛围与背景 |
| 👤 **人物特征** | `tags/character_base/` | 23 | 2,589 | 基数性别、发色发型、瞳色五官、妆容与美甲（新增）、职业与身份（归位）、表情体型与亚人特征 |
| 👗 **服饰** | `tags/outfit_group/` | 22 | 5,010 | 上衣、外套大衣（新增）、制服套装（新增）、连体服、泳装（新增）、盔甲护具（新增）、帽子头盔（新增）、下装内衣鞋袜与穿搭状态 |
| 🏃 **动作** | `tags/action_group/` | 8 | 3,013 | 姿势、手势、持物操作、头部/嘴部/腿脚动作、日常双人互动与进阶亲密动作 |
| 💧 **体液** | `tags/body_state_group/` | 3 | 185 | 汗泪唾液与呼吸、伤痕与战斗血迹、特殊体液状态 |
| 🎒 **道具与生物** | `tags/props_group/` | 12 | 3,035 | 日常物品、食品、数码电子（新增）、乐器音频（新增）、植物花卉（新增）、餐具器皿（新增）、工具武器、载具与幻想生物 |
| 🏙️ **场景** | `tags/scene_group/` | 6 | 904 | 室内场所、家具与家居（新增）、城市人文建筑、自然风光、奇幻科幻与天气时间 |
| 🧩 **其他** | `tags/concept_meta_group/` | 6 | 1,372 | 元素特效、文字与符号打码、概念情境梗、节日活动与元数据媒介 |
| ⛔ **负面提示词** | `tags/negative/` | 3 | 129 | 人体与手部畸形、画质与画面瑕疵、水印文字与版式打码（V1.2 细分拆解） |
| **全库总计** | — | **90** | **19,681** | **结构清晰 · 支持本地实时落盘与手工编辑 JSON 同步生效** |

---

## 🚀 快速启动指南

### 双启动模式对比

| 启动模式 | 启动方式 | 磁盘持久化与 SQLite 全量推荐 | 说明 |
| :--- | :--- | :---: | :--- |
| **🚀 本地服务模式（推荐）** | 双击 **`启动.bat`** | ✅ 完整支持 | 自动优先检测 **Node.js 22.5+**（内置 `node:sqlite`），旧版 Node 自动优先切换 **Python 3**（`sqlite3`），自动避让占用端口并实时写入磁盘 JSON |
| **🌐 纯静态离线模式** | 双击 **`danbooru_prompt.html`** | ⚡ JS 兜底推荐 / 可选目录直写 | 免装环境双击即开，自动使用增强版 JS 兜底推荐包；在 Chrome / Edge 中点击顶部状态徽标可授权目录直写 |

### 克隆与运行

```bash
git clone https://github.com/JohnKing1314/Danbooru-Prompt.git
cd Danbooru-Prompt
```

- **Windows 一键启动**：直接双击根目录下的 `启动.bat`（自动探测环境、避让占用端口并打开浏览器）。
- **命令行启动（Windows / macOS / Linux）**：

```bash
# 方式一：Node.js 零依赖主服务（推荐 Node >= 22.5 以启用原生 node:sqlite 全量引擎）
node tag-server.mjs

# 方式二：Python 3 零依赖全量服务（Python >= 3.8，内置 sqlite3 支持全量推荐引擎）
python script/tag_server.py

# 手动编辑 tags/、help.md 或 update.md 后重建所有离线加载器
python script/sync_loaders.py
```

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
├── 启动.bat                       # Windows 一键启动器（优先 Node 22.5+ / Python 3 SQLite 引擎）
├── tag-server.mjs                 # Node.js 零依赖主同步服务（含白名单防护、写锁与端口重抽）
├── danbooru_prompt.html           # 纯静态离线单页入口（V1.2）
├── README.md                      # 项目说明文档
├── help.md                        # 详细使用与操作指南（V1.2）
├── update.md                      # 最新版本更新日志（V1.2）
├── layout-order.json              # 分类展示排序配置
├── user-data.json                 # 用户偏好、收藏与历史同步文件
├── docs/images/                   # README 封面、架构示意图与 16:9 实机截图
├── js/                            # 前端核心与 Node 推荐模块
│   ├── app.js                     # 核心交互、防撕裂抽卡、图片解析与推荐抽屉
│   ├── app-layout.js              # 模块化页面布局模板
│   ├── app-styles.css             # 主界面样式表
│   ├── ai.js                      # AI 助手工具链与词库检索
│   ├── app-shell.mjs              # Node 动态页面入口生成器
│   ├── offline-rec-engine.mjs     # Node 原生 node:sqlite 全量离线推荐引擎
│   └── external-fs-engine.js      # 本地服务与浏览器目录双模持久化引擎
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
└── materials/                     # 轻量化深浅双色毛玻璃主题与图标资源
```

---

## 📄 开源许可与致谢

- **开源协议**：本项目遵循 **MIT License** 开源许可协议。
- **特别致谢 — 智能关联推荐与画师风格推荐源头作者**：衷心感谢 **[SuzumiyaAkizuki](https://github.com/SuzumiyaAkizuki)** 及其开源项目 **[DanbooruSearchOnline](https://github.com/SuzumiyaAkizuki/DanbooruSearchOnline)**。本工作台的 **智能关联推荐（NPMI 共现补全与分组推荐）** 与 **画师风格推荐（标签-画师关联映射与画像排序）** 功能思路与离线数据构建均借鉴于该项目。
- **标签与别名规范**：参考 [Danbooru](https://danbooru.donmai.us/) 社区共识。
- **反馈与共建**：如有问题或建议欢迎提交 Issue / Pull Request，或联系 `813143570@qq.com`。
