# 更新日志

## V1.3.1 更新（2026-12-15）

- **新增两大 Rust WebAssembly 液态玻璃 UI 物理与光学引擎**（与既有 3 个计算引擎共同组成 5 大零依赖 Rust WASM 模块，全部采用 Rust Edition 2024、`#![deny(unsafe_code)]`、显式 OOM 防护、懒编译与纯 JS 自动兜底）：
  - **液态玻璃下拉菜单引擎**（`rust/glass-menu-wasm/` → `js/glass-menu-wasm.js` + `materials/liquid-glass-dropdown/`，视觉与动效参考 LeiBox `liquid-glass-dropdown-menu`）：在 Rust 侧完成耦合阻尼弹簧物理求解（实测 0.8 微秒/帧）、`stretch` 模式液态连接颈贝塞尔几何、悬浮高亮胶囊弹性滑动与有向距离场（SDF）玻璃倒角光学边框渲染；落地主界面排序选择器、设置弹窗全量选择器、版式/模板选择器、批量「分级」四合一动作菜单，并将全局右键上下文菜单（`#ctxMenu`）升级为同款液态玻璃卡片。
  - **液态玻璃开关折射引擎**（`rust/glass-switch-wasm/` → `js/glass-switch-wasm.js` + `materials/liquid-glass-switch/`，参考 LeiBox `liquid-glass-switch`）：采用纯安全 Rust 实时解析斯涅尔折射、三通道微色散、菲涅尔高光边与柔和投影渲染（无需占用浏览器 WebGL2 上下文，实测 0.37–1.37 毫秒/帧）；静止态为纯白胶囊与语义彩色轨道，按压/拖动/切换时弹性膨胀为 1.55 倍透明折射透镜并支持轻拨速度吸附；全面替换设置弹窗四色开关、主界面右侧排序/MOSS 常驻开关、高频工具弹窗模式开关及随机组合动态开关。
- **主界面、侧边栏与批量选择栏全面交互重构与美化**：
  - **左侧侧边栏分区重构与全量右键导出**：将 NSFW 栏目独立成组，上下均以分隔线与正向/负面提示词及自定义分开；全部、角色库（含游戏/番剧/VTuber）、正向提示词、NSFW（含映射子大类）与自定义均新增右键导出数据包功能；正向子大类（如画风与构图）与负面提示词右键精简为「重命名 / 导出 / 删除」三项；收藏与最近右键管理保持不变；全局拦截空白区与无右键功能按钮的浏览器默认右键菜单（保留文本输入框复制粘贴）。
  - **界面减噪与快捷操作**：移除中间小分类标题栏右侧常驻的标签数量文字，改为鼠标长停 750ms 浮层显示；左上角图标禁止拖动并改为点击即可快速切换 Q版动漫 / DP 字母图标并持久化；中间功能栏改为「收回全部小分类」（仅收回、隐藏数量计数），并与排序、选择、导入、导出按钮统一接入液态玻璃底座。
  - **批量选择栏精简与「分级」四合一**：删除「文件夹式选择」徽章与全部快捷键指导文字，保留已选计数与「全选 / 反选 / 取消全选 / 复制 / 移动 / 分级 / 删除 / 退出选择」8 项操作并全部液态玻璃美化；原四个安全分级按钮合并为向下展开的 `stretch` 液态玻璃下拉菜单「分级」。
- **逆向识别窗口体验升级与短词误匹配 Bug 修复**：
  - **操作区精简**：删除「未收录加入自定义」开关，将「清空当前已选」开关改为独立按钮置于「解析」按钮旁，避免解析时意外覆盖右侧已选提示词。
  - **已识别标签区接入点击与拖拽框选**：为逆向识别下方已识别标签区（`#parseChips`）接入与主界面一致的单击多选、Shift 区间连选、Ctrl 多选与左键拖拽矩形框选功能（完全独立于主界面框选逻辑，互不干扰），支持对已选标签执行全选、反选、取消全选、复制、移除、导入自定义或仅应用所选；未收录标签交互调整为单击选择、双击修改中文释义。
  - **修复短字母与无关联别名误识别 Bug**：修复输入如 `gg` 被官方别名库与中文查表误识别为 `guilty gear`（罪恶装备），以及 `aa`/`bb`/`cc`/`hi`/`ed`/`qq`/`xx`/`zz`/`asd`/`wtf`/`lol` 等未识别短词套用已存在标签翻译或触发无意义短词自动翻译的问题；未识别词不再回查库内或别名译文，同时在解析器、中文查表与自动翻译队列三层同步加入短纯字母数字、单字符重复与低频画师安全隔离规则，完整保留 `4k`/`8k`/`3d`/`xd`/`dj` 等精选短标签准确识别，并修复联网翻译失败时「翻译中…」残留不消失的问题。
- **交互一致性与细节修复**：
  - **应用到已选不再污染自定义**：修复图片解析（`#modalImg`）等「应用到已选」流程将未收录提示词自动写入自定义分类的问题；所有应用操作仅写入右侧已选/负面列表，自定义分类仅通过显式「导入自定义 / 保存到自定义」入口写入。
  - **左右键交互音效统一**：升级 `materials/sfx/ui-sound.js`（同步 `build-sfx.mjs`），鼠标右键点击功能按钮、交互区域与空白区域时，按下与松开音效与左键完全一致。
  - **页面防误触右键滑动后退与关闭保护**：全局关闭页面横向弹性回弹导航（`overscroll-behavior-x: none`），拦截右键拖拽手势、鼠标侧键后退与 `popstate` 误回退，并在右键按下/拖动后的 2.5 秒窗口内启用离页确认以防误关或误刷新（正常点击标签关闭不受打扰）。
  - **随机组合开关栏与全站工具栏单行横向滑动适配**：随机组合开关栏（`#randSwitchBar`）、顶部功能菜单栏（`.logo-subbar`）、中间功能栏（`.content-tools`）、批量选择栏（`#batchActionBar`）、逆向识别选择栏（`#parseSelBar`）及窄屏随机设置顶栏统一升级为单行横向滑动（零纵向滚动条、隐藏横向滚动条、支持触屏滑动与桌面滚轮横向滚动，同时完整保留液态玻璃开关与按钮的视觉溢出不裁切），窄屏与手机端不再出现杂乱换行；并隐藏短下拉菜单错峰入场时右侧偶现的瞬时滚动条，优化 `stretch` 连接颈收起阶段渲染，修复右键菜单重复监听首帧闪烁及弹出时自动收起标签悬浮提示。
- **文档、配图与帮助弹窗升级**：
  - **帮助弹窗支持本地图片与 Edge 手势防误触指南**：升级 `renderMarkdownToHtml` 安全支持本地相对路径 Markdown 图片与分隔线渲染，在 Node/Python 双服务端静态白名单中开放 `docs/` 目录；裁剪并设计 Edge 关闭右键鼠标手势指引图（`docs/images/edge-disable-mouse-gestures.png`），连同直达设置地址 `edge://settings/appearance/browserBehavior` 同步写入 `help.md`、`js/help-loader.js` 与 `README.md`。
  - **主配图去版本号与封面 UI 简图重构**：清除 `docs/images/hero-banner.jpg`、`docs/images/gacha-pipeline.jpg` 与 `docs/images/rec-architecture.jpg` 中的旧版 `V1.2` 版本号标注，将封面图右侧毛玻璃 UI 简图按当前项目三栏真实布局重绘（同步更新 `19,682 Tags` 与 `Node 22.13+` 标注）。

## V1.3 正式版（2026-12-14）

- **版本号全项目统一升级至 V1.3**：全面同步静态主页（`danbooru_prompt.html`）、前后端动态入口壳（`js/app-shell.mjs`、`script/app_shell.py`）、Node/Python 双引擎同步服务（`tag-server.mjs`、`script/tag_server.py`）、数据同步与离线构建脚本（`script/sync_loaders.py`、`script/build_offline_rec_db.py`、`script/anima_tag_optimizer.py`、`js/offline-rec-engine.mjs`、`script/offline_rec_engine.py`）、前端核心与布局样式、Windows 启动脚本（`启动.bat`）、数据清单索引、帮助指南（`help.md`）与 `README.md` 版本标识。
- **三大 Rust WebAssembly 零依赖核心加速引擎上线**（源码位于 `rust/`，编译内联为独立 JS 胶水包，支持首次使用懒编译、异常自动恢复与 JS 无缝兜底）：
  - **33.6 万全量离线词典极速检索引擎**（`rust/dict-search-wasm/` → `js/dict-search-wasm.js`，40.91 KiB）：采用紧凑 Flat-Arena 内存结构加速主搜索与输入联想评分，首次搜索时懒编译与懒索引，完全保持精选分类词库编辑与检索逻辑独立。
  - **PNG / JPEG / WebP 全链路二进制元数据解析引擎**（`rust/img-meta-wasm/` → `js/img-meta-wasm.js`，41.28 KiB）：支持 PNG `tEXt`/`iTXt`/`zTXt`（内置 RFC 1950/1951 同步 Inflate 与 Adler-32 校验）及 JPEG/WebP EXIF 提取，在跨入 WASM 内存前直接跳过大体积 `IDAT` 像素块以降低峰值内存。
  - **番茄 Gilbert 2D 图片混淆与 PNG CRC32 引擎**（`rust/tomato-wasm/` → `js/tomato-wasm.js`，22.10 KiB）：加速图片混淆加解密像素重排与 CRC32 计算，并在超大图片处理完成或调用 `releaseCache()` 后主动释放 `WebAssembly.Memory` 归还浏览器内存。
- **全新液态玻璃按钮底座、像素日夜切换器与零延迟触感音效**：
  - **液态玻璃按钮统一物理底座**（`materials/liquid-glass-button/`，参数灵感参考 LeiBox `liquid-glass`）：为顶栏、工具栏、弹窗、番茄混淆操作区及 Toast 提示浮层统一接入阻尼弹簧、橡皮筋拉扯与指针镜面高光效果，弹簧收敛后动画循环自动休眠（零空闲 CPU 开销）。
  - **像素日夜主题切换器与 GPU 实时过渡**（`materials/pixel-toggle/`）：替换原灯泡主题按钮，支持 WebGL2 折射着色器与 Canvas 2D 回退、像素日月粒子散聚物理、环绕光带及点击/拖拽切换；结合 `startViewTransition` 实现随滑块拖拽距离实时 GPU 连续渐变，并在切换瞬间抑制海量词条卡片的 CSS 过渡风暴。
  - **零延迟触感交互音效引擎**（`materials/sfx/ui-sound.js` 与 `materials/sfx/build-sfx.mjs`）：构建期零交叉前置裁剪 48kHz 16-bit 立体声 PCM 并同步创建 `AudioBuffer`（<0.2ms），按主题切换 > 交互控件 > 空白区域三级优先级匹配按下与抬起双瞬态；默认关闭零后台开销，可在系统设置「交互与辅助 → 交互音效」按需开启。
  - **材质索引与静态服务扩展**：同步更新 `materials/materials-loader.js`，并在 Node/Python 双服务端补充 `.mp3` 与 `.wasm` 的 MIME 类型支持。
- **侧边栏库外提示词识别与快捷入库工作流**：
  - 右侧已选列表与角色子词自动检测未收录于主词库及自定义词库的词条并标注 `库外` 徽章；优化标签右键菜单，补充「在词库中定位」、「移出已选」及库外词快捷导入入口。
  - 新增「侧边栏库外提示词快捷导入弹窗」（`modalImportSidebarTag`）：支持智能预判目标大/小分类、查询离线词典热度与关键词、指定四级安全分级、检测他类重名并选择移动，以及未连接本地服务时一键挂载项目目录或重试服务连接；支持右键一键将侧边栏内全部库外词智能预分类并批量送入暂存区。
- **四级非阻塞首屏启动与交互细节全面打磨**：
  - **四级渐进式加载架构**（`danbooru_prompt.html`、`js/app-shell.mjs`、`script/app_shell.py`、`js/external-fs-engine.js`）：移除 HTML 外壳中对 46MB 离线词库脚本的阻塞式同步加载；首屏优先恢复主题、音效与界面骨架，下一帧异步载入核心标签/角色库，随后在浏览器空闲期串行按需载入 `alias` / `fullDict`（HTTP 服务模式下推荐交由 SQLite 引擎托管，`artist` / `cooc` 仅在回退时按需加载）。
  - **导航与弹窗体验升级**：左侧导航栏新增单组手风琴自动收起与对称间距重构；随机组合级联菜单加入几何预测锥（Aim Cone）防斜向移动误关；右侧双击定位升级为外置双对比中性聚焦环 + 双雷达扩散波纹，100% 保留内部安全分级底色；统一系统设置弹窗排版与圆角开关控件，补充角色小分类标题栏「＋ 新增」快捷入口与中文/NSFW/主题/音效切换 Toast 反馈。
- **用户数据一致性重构、双引擎幂等写盘与仓库工程规范**：
  - **用户数据 `profileId` 重置同步保护**：重构 `tag-server.mjs`、`script/tag_server.py`、`script/sync_loaders.py` 与 `js/external-fs-engine.js` 的用户数据读写逻辑；当本地 `user-data.json` 被删除或重建时自动签发全新 `profileId` 与干净默认配置，前端检测到 `resetDetected` 后自动清理旧 `localStorage` 并触发 `window.__ON_USER_DATA_RESET__`，防止旧浏览器缓存反向覆盖新档；入口页面与 `/js/user-data-loader.js` 响应头改为 `Cache-Control: no-store`。
  - **双引擎幂等写盘防抖**：服务端与同步脚本全面改用内容对比写盘（`writeJsonPrettyIfChanged`，忽略 `updatedAt` 比较实际结构）及 `tags-loader.js` 内容比对跳过机制，避免无实质改动时产生多余写盘与无效时间戳变更。
  - **启动器探测优化与词库微调**：`启动.bat` 改为直接执行 `node -e "require('node:sqlite')"` 探测原生 SQLite 模块可用性并同步修正文档中的 Node.js 22.13+ 说明；`tags/outfit_group/outfit_group_accessory.json` 增补 1 条标签（全库精选标签更新为 **19,682** 条，服饰大类 5,011 条，`q` 分级 862 条）。
  - **工程规范化与运行态解耦**：新增 `.gitattributes` 统一跨平台换行符（文本文件 LF、`.bat`/`.cmd` 为 CRLF，二进制/WASM/SQLite/图片标记为 binary）；更新 `.gitignore` 忽略 `rust/*/target/` 与本地运行态文件（`user-data.json`、`js/user-data-loader.js`、`js/server-port.js`），并将这 3 个个人运行态文件移出 Git 版本跟踪。
