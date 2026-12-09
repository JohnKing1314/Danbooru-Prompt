<div align="center">

# 🎨 Danbooru-Prompt V1.1

### 现代化二次元 AI 绘画提示词编排、角色立绘库与本地同步工作台

**零依赖 · 纯原生 · 极速离线 · Node / Python 双引擎实时落盘 · 适配 WebUI / NovelAI / ComfyUI / Anima**

[![Version](https://img.shields.io/badge/version-V1.1-blue.svg?style=flat-square)](update.md)
[![Node](https://img.shields.io/badge/node-%3E%3D18.0.0-339933.svg?style=flat-square&logo=node.js)](https://nodejs.org/)
[![Python](https://img.shields.io/badge/python-%3E%3D3.8-3776AB.svg?style=flat-square&logo=python)](https://www.python.org/)
[![Danbooru Tags](https://img.shields.io/badge/Danbooru%20Tags-19%2C533-8A2BE2.svg?style=flat-square)](tags/)
[![Anime Characters](https://img.shields.io/badge/Characters-2%2C322%20(100%25%20Portraits)-FF69B4.svg?style=flat-square)](img/)
[![Offline Dict](https://img.shields.io/badge/Offline%20Dict-336K%2B-00B4D8.svg?style=flat-square)](tags/_offline_db_/)

<p align="center">
  <a href="#-核心规模与能力总览">数据规模</a> •
  <a href="#-v11-重点升级">V1.1 升级</a> •
  <a href="#-防撕裂随机抽卡引擎">防撕裂抽卡</a> •
  <a href="#-核心功能特性">功能特性</a> •
  <a href="#-词库分类架构">词库架构</a> •
  <a href="#-快速启动指南">快速启动</a> •
  <a href="#-目录结构">目录结构</a>
</p>

</div>

---

## 🌟 核心规模与能力总览

| 模块 | 当前规模 | 核心特性 |
| :--- | :--- | :--- |
| **精选分类词库** | **9 大类 · 76 子分类 · 19,533 条** | 100% 中英对照，四级安全分级（🔵 16,843 / 🟡 1,514 / 🟠 850 / 🔴 326） |
| **离线全量引擎** | **336,171** 词典 · **198,486** 别名 · **14,457** 共现 · **5,877** 画师 | 毫秒级拼音/中英检索联想、别名自动纠偏、NPMI 智能补全与画师推荐 |
| **可视化角色库** | **2,322 名角色 · 48 个作品 IP**（100% 立绘覆盖） | 一行四卡展示，一键注入触发词与全套外观 Tag，支持本地图片拖拽替换与同步更名 |
| **图片逆向解析** | **PNG / JPEG / WebP 全链路元数据** | 支持 PNG `tEXt`/`iTXt`/`zTXt` 解压与 Exif SubIFD 解析，兼容 WebUI / ComfyUI / NovelAI / InvokeAI |
| **AI 助手与抽卡** | **直连 OpenAI 兼容接口 + V1.1 防撕裂规则引擎** | 直接检索本地 19,533 标签与 2,322 角色树，支持视觉识图与自定义抽卡方案 |
| **扩展库与微服务** | **299 套预设 · 12 套模板 · Node/Python 零依赖双引擎** | 双向实时写入磁盘 JSON，内置原子落盘、路径越界防护与浏览器目录直写 |

---

## ✨ V1.1 重点升级

- **角色库规模与展示升级**：角色库扩充至 **2,322 名**（100% 配套立绘），角色卡片网格优化为 **一行四个** 并支持窄屏自动降列；移除右侧冗余的 MOSS 自然语言草稿框，保留 MOSS 模式开关与侧边栏状态持久化。
- **浅色毛玻璃与交互打磨**：集中修复 16 项浅色主题对比度、移动端抽屉遮罩与焦点隔离、弹窗层级、角标防重叠及悬浮提示边界问题。
- **AI 助手与图片解析完善**：全部入口统一接入 `js/ai.js` 并直接加载外置标签树/角色树；新增 PNG `zTXt` 解压、Exif SubIFD（`0x8769`）递归解析、NovelAI `uc` 负面词保留与 InvokeAI 元数据解析。
- **双引擎服务与数据同步加固**：Node 与 Python 双服务全面对齐，修复畸形 URL、空 ID / 受保护目录校验、路径遍历防护与离线共现/画师推荐键名映射，启动不再误删手动新增的分类目录。

> 完整更新记录请参阅 [update.md](update.md)，详细操作技巧请参阅 [help.md](help.md)。

---

## 🎲 防撕裂随机抽卡引擎

针对二次元 AI 绘图常见的画面逻辑冲突（裙装外叠长裤、多人词污染、角色外貌被随机词篡改、画风混抽失真等），工作台内建**四重防撕裂机制**：

```mermaid
flowchart TD
    subgraph L1["第一层：单人主体纯化"]
        A1["主体基准: 1girl, solo"]
        A2["人物基础: 自动过滤多人群体冲突词"]
        A3["发色 / 发型 / 瞳色 / 表情: 独立权重单选"]
    end

    subgraph L2["第二层：服饰协调防穿模"]
        B1["上装 / 主服饰抽取"]
        B2{"是否为连身裙 / 和服 / 连体服?"}
        B3["自动跳过下装抽取"]
        B4["正常按概率抽取下装与鞋袜配件"]
        B1 --> B2
        B2 -- 是 --> B3
        B2 -- 否 --> B4
    end

    subgraph L3["第三层：机位景别与光影稳定"]
        C1["景别机位 (camera) + 姿势姿态 (pose)"]
        C2["单人动作 (action) + 质感光影 (lighting)"]
    end

    L1 --> L2 --> L3
```

### 四大快捷开关说明

| 开关 | 默认状态 | 机制说明 | 推荐场景 |
| :--- | :---: | :--- | :--- |
| **含质量词** (`sw_quality`) | ON | 注入 `masterpiece, best quality, score_7` 等前缀并单选 1 个画风词 | 日常创作常驻开启 |
| **含画师** (`sw_artist`) | OFF | 严格单选 1 名画师（带 `@` 前缀），避免多画师混抽导致画面失真 | 探索画风灵感时开启 |
| **含角色** (`sw_char`) | OFF | 抽取动漫角色并自动屏蔽外貌与服装冲突通道，保留角色原生特征 | 同人角色盲盒抽卡 |
| **含nsfw** (`sw_nsfw`) | OFF | 屏蔽常规下装并按校准后的真实 `q`/`e` 通道抽取私密衣饰与氛围词 | 进阶创作按需开启 |

---

## 🔍 核心功能特性

### 1. 右侧已选提示词工作台
- **单击临时禁用**：左键单击标签文字区域即灰显划掉，输出与复制时自动排除，再次单击恢复。
- **双击精准定位**：双击标签最左侧区域，中间主视图自动展开对应分类（含自定义分类）、滚动定位并闪烁高亮。
- **悬停滚轮调权**：鼠标悬停在权重数字上滚动滚轮直接调节权重（默认 `±0.05`，按住 `Shift` 为 `±0.1`）。
- **自由拖拽与锁定**：按住 `⋮⋮` 拖拽调序；支持单词 `🔒` 锁定与角色卡片组整组折叠/全锁。
- **多语法与 MOSS 开关**：支持 `WebUI` `(tag:1.2)`、`NovelAI` `{tag}`/`[tag]`、`Anima` `(tag:1.2)` 一键切换，并提供 MOSS 混编开关。

### 2. 极速搜索、离线联想、共现与画师推荐
- **多维度检索**：支持英文、中文释义、拼音及拼音首字母毫秒级检索 19,533 条精选标签与 2,322 名角色。
- **33.6 万词典联想与别名纠偏**：输入 2 字符起即时弹出联想菜单，支持 `↑`/`↓`/`Tab`/`Enter` 快捷补全，并基于 19.8 万别名表自动规范化。
- **离线 NPMI 推荐与画师推荐**：根据当前已选词实时推荐高共现关联词与契合画师，全程离线可用。

### 3. 2,322 名全高清立绘角色库
- **🎮 游戏类（16 作品 · 1,452 名）**：《舰队Collection》（343）、《蔚蓝档案》（160）、《明日方舟》（153）、《原神》（132）、《崩坏：星穹铁道》（109）、《火焰纹章》（97）、《东方Project》（95）、《鸣潮》（73）、《碧蓝航线》（73）、《公主连结》（48）等。
- **📺 番剧类（31 作品 · 815 名）**：《偶像大师》（257）、《赛马娘》（125）、《孤独摇滚》（79）、《Fate》（79）、《Love Live!》（50）、《BanG Dream!》（44）等。
- **🎤 VTuber 类（55 名）**：hololive 主流成员。
- **一行四卡 + 拖拽换图**：全员 100% 配套立绘，支持本地图片拖拽上传至 `img/<大类>/<作品>/`，修改角色名或迁移分组时自动同步重命名立绘。

### 4. 图片元数据解析、AI 助手与批量暂存管理
- **全格式识图解析**：拖拽图片即可解析 PNG（`tEXt`/`iTXt`/`zTXt`）、JPEG/WebP EXIF（含 Exif SubIFD）、WebUI、ComfyUI、NovelAI 与 InvokeAI 参数并一键载入。
- **内置 AI 助手**：支持 OpenAI 兼容 API 直连，读取本地完整词库与角色库辅助选词、扩写与视觉识图。
- **批量导入、暂存库与全库查重**：支持 Excel 粘贴多列映射、JSON 分类包识别、严格去重开关可控、暂存库框选批量入库，以及全库重复词一键清理。

### 5. 四级安全分级与一键隔离
- 🔵 `g: General`（16,843 条）· 🟡 `s: Sensitive`（1,514 条）· 🟠 `q: Questionable`（850 条）· 🔴 `e: Explicit`（326 条）。
- 顶部 NSFW 开关关闭时，网格列表与离线联想自动屏蔽 🟠/🔴 词条。

---

## 📂 词库分类架构

当前磁盘实测共收录 **9 大分类 · 76 个子分类 · 19,533 条精选标签**（无重复、全中英对照）：

| 大分类 | 目录路径 | 子分类数 | 标签数 | 覆盖核心内容 |
| :--- | :--- | :---: | :---: | :--- |
| 🎨 **画风与构图** | `tags/style_group/` | 6 | 3,438 | 画质基线、画师、艺术风格、镜头机位、构图与光影渲染 |
| 👤 **人物特征** | `tags/character_base/` | 21 | 2,343 | 人数主体、发色发型、瞳色五官、表情神态、肤色体型、尾巴翅膀等 |
| 👗 **服饰** | `tags/outfit_group/` | 18 | 5,164 | 上装外套、连身裙套装、下装、内衣泳装、鞋袜、头饰配饰、职业制服与穿搭状态 |
| 🏃 **动作** | `tags/action_group/` | 8 | 2,994 | 姿势姿态、手势、持物、头部/嘴部/腿脚动作与社交互动 |
| 💧 **体液** | `tags/body_state_group/` | 3 | 181 | 汗液泪水、体液与特殊身体状态 |
| 🎒 **道具与生物** | `tags/props_group/` | 8 | 2,903 | 日常物品、食物、武器、载具、动物生物与特殊道具 |
| 🏙️ **场景** | `tags/scene_group/` | 5 | 1,023 | 自然风光、室内环境、城市街景、奇幻科幻与天气时间 |
| 🧩 **其他** | `tags/concept_meta_group/` | 6 | 1,359 | 视觉特效、符号元素、节日事件、主题概念与元信息 |
| ⛔ **负面提示词** | `tags/negative/` | 1 | 128 | 通用低画质与畸形修复负面基线词 |
| **全库总计** | — | **76** | **19,533** | **结构清晰 · 可直接手工编辑 JSON 同步生效** |

---

## 🚀 快速启动指南

### 双启动模式对比

| 启动模式 | 启动方式 | 磁盘实时持久化 | 说明 |
| :--- | :--- | :---: | :--- |
| **🚀 本地服务模式（推荐）** | 双击 **`启动.bat`** | ✅ 支持 | 自动优先启动 Node.js 零依赖主服务（无 Node 时自动切换 Python 3），所有编辑实时写回磁盘 JSON |
| **🌐 纯静态离线模式** | 双击 **`danbooru_prompt.html`** | ❌ 默认会话重置 | 免装任何运行环境双击即开；在 Chrome / Edge 中点击顶部状态徽标可授权项目目录开启直写 |

### 克隆与运行

```bash
git clone https://github.com/JohnKing1314/Danbooru-Prompt.git
cd Danbooru-Prompt
```

- **Windows 一键启动**：直接双击根目录下的 `启动.bat`（自动分配可用端口并打开浏览器）。
- **命令行启动（Windows / macOS / Linux）**：

```bash
# 方式一：Node.js 零依赖主服务（推荐，Node >= 18）
node tag-server.mjs

# 方式二：Python 3 零依赖备用服务（Python >= 3.8）
python script/tag_server.py

# 手动编辑 tags/ 或 docs 后重建所有离线加载器
python script/sync_loaders.py
```

---

## ⌨️ 常用快捷键

| 快捷键 | 功能说明 |
| :--- | :--- |
| `/` | 聚焦顶部全局搜索框 |
| `Ctrl + Enter` | 复制当前格式化提示词 |
| `Ctrl + Z` / `Ctrl + Y` | 撤销 / 重做编辑操作 |
| `Ctrl + A` | 全选当前已展开小分类内的标签 |
| `Ctrl + I` | 反选当前视图标签 |
| `Ctrl + D` | 取消全部批量选中 |
| `Esc` | 逐层关闭最顶层弹窗或浮层 |

---

## 📁 目录结构

```text
Danbooru-Prompt/
├── 启动.bat                   # Windows 一键启动脚本（自动切换 Node / Python）
├── tag-server.mjs             # Node.js 零依赖主同步服务
├── danbooru_prompt.html       # 纯静态离线单页入口
├── README.md                  # 项目说明文档
├── help.md                    # 详细使用与操作指南
├── update.md                  # 版本更新日志（V1.1）
├── layout-order.json          # 分类展示排序配置
├── user-data.json             # 用户偏好、收藏与历史同步文件
├── js/                        # 前端核心模块
│   ├── app.js                 # 核心交互、抽卡规则、图片解析与状态管理
│   ├── app-layout.js          # 模块化页面布局模板
│   ├── app-styles.css         # 主界面样式表
│   ├── ai.js                  # AI 助手工具链与词库检索
│   ├── app-shell.mjs          # Node 动态页面入口生成器
│   └── external-fs-engine.js  # 本地服务与浏览器目录双模持久化引擎
├── script/                    # Python 服务与离线维护工具
│   ├── tag_server.py          # Python 3 零依赖备用同步服务
│   ├── app_shell.py           # Python 动态页面入口生成器
│   ├── sync_loaders.py        # 磁盘全量扫描与离线 JS 加载器重建脚本
│   └── anima_tag_optimizer.py # Anima 官方标签规范化脚本
├── tags/                      # 模块化分级词库、角色库与离线数据库
│   ├── _characters_/          # 2,322 名角色数据与索引（games / anime / vtuber）
│   ├── _offline_db_/          # 33.6 万词典、19.8 万别名、共现与画师库
│   ├── tags-loader.js         # 前端预编译离线词库加载器
│   └── index.json             # 分类树总清单索引
├── img/                       # 2,322 名角色分层立绘库（img/<大类>/<作品>/）
├── libraries/                 # 统一扩展库（299 预设 / 12 模板 / 抽卡方案）
└── materials/                 # 毛玻璃主题样式与矢量图标资源
```

---

## 📄 开源许可与致谢

- 本项目遵循 **MIT License** 开源许可协议。
- 标签体系与别名规范参考 [Danbooru](https://danbooru.donmai.us/) 社区共识。
- 欢迎提交 Issue 与 Pull Request 共同完善二次元 AI 绘画提示词生态。
