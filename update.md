# 更新日志

## V1.2 正式版（2026-12-09）

- **版本号全项目统一升级至 V1.2**：全面同步主页面、前后端双引擎服务、启动脚本、数据清单索引、帮助指南、更新日志与 README 版本标识。
- **离线全量智能关联推荐与画师风格推荐引擎上线**（推荐思路与数据构建借鉴 [SuzumiyaAkizuki](https://github.com/SuzumiyaAkizuki) 的开源项目 [DanbooruSearchOnline](https://github.com/SuzumiyaAkizuki/DanbooruSearchOnline)）：
  - 新增本地 SQLite 全量离线推荐数据库 `tags/_offline_db_/offline-rec.sqlite`（95.28 MiB），覆盖 **55,028** 个标签索引、**54,834** 组共现种子、**3,965,574** 条 NPMI 共现关系边、**26,120** 位画师档案、**653,317** 条标签-画师关联边与 **90** 组关联标签簇。
  - 新增 Node.js 22.5+ 原生 `node:sqlite` 引擎（`js/offline-rec-engine.mjs`）与 Python 3 标准库 `sqlite3` 引擎（`script/offline_rec_engine.py`），在旧版 Node 或纯静态离线模式下自动无缝降级至增强版 JS 兜底库（16,521 组共现种子 / 20,142 位画师档案）。
  - 升级右侧工作台「智能关联推荐」与「画师风格推荐」双抽屉面板，支持多标签联合加权评分、关联标签组浏览、画师高频特征展示与 NSFW 安全分级过滤。
- **新增与细化词库分类，精选规模扩充至 9 大类 · 90 子分类 · 19,681 条**：
  - 在原有 76 个子分类基础上扩充重组至 **90 个子分类**，精选无重复标签达 **19,681 条**（🔵 `g` 16,944 / 🟡 `s` 1,545 / 🟠 `q` 861 / 🔴 `e` 331）。
  - 新增细分分类：**画质与评分**（`quality`）、**妆容与美甲**（`makeup_nails`）、**盔甲与护具**（`armor`）、**帽子与头盔**（`hats`）、**外套与大衣**（`outerwear`）、**泳装**（`swimwear`）、**制服与套装**（`uniforms`）、**数码与电子**（`digital_devices`）、**乐器与音频**（`instruments`）、**植物与花卉**（`plants_flowers`）、**餐具与器皿**（`tableware`）、**家具与家居**（`furniture`）；将 **职业与身份**（`occupation_uniform`）归位至「人物特征」大类；将「负面提示词」拆分为 **人体与手部畸形**、**画质与画面瑕疵**、**水印文字与版式打码** 3 个子分类。
- **修复侧边栏锁定 Tag 无法正常清除的 Bug**：
  - 修复右侧已选列表仅剩已锁定标签或已锁定角色时点击清空无响应、无法清除的问题；当无未锁定项可删或按住 `Shift` 点击清空时，弹窗确认后可一键解除锁定并强制清空全部内容（支持 `Ctrl + Z` 撤回）。
  - 修复多角色共用特征标签时的锁定状态归属冲突，避免解锁单个角色时误解其他已锁定角色的共有标签；清空未锁定角色时自动解绑孤立的 `fromCharKey` 关联。
- **修复图片解析预览图显示异常**：
  - 修复图片元数据解析弹窗在上传、切换或清空图片时预览图无法正常显示、旧图残留或重置不彻底的问题，完善预览 `hidden` 状态切换、对象 URL 释放与输入框重置。
- **修复启动器端口占用冲突 Bug 与双引擎探测逻辑**：
  - 修复 `tag-server.mjs` 与 `script/tag_server.py` 在端口被占用（`EADDRINUSE` / `EACCES`）自动切换随机端口重绑时事件监听重复触发或重复弹出浏览器窗口的问题，改用单次监听（`once`）、原子写入 `js/server-port.js` 并增加 `browserOpened` 保护标记。
  - 优化 `启动.bat` 环境探测顺序：优先启用支持原生 `node:sqlite` 的 Node.js 22.5+，旧版 Node 自动优先切换 Python 3 全量 SQLite 服务，缺少 Python 时再平滑回退旧版 Node JS 兜底模式或纯静态页面。
- **代码优化、安全漏洞修复与细节小 Bug 修复**：
  - **服务端安全加固**：为 Node 与 Python 静态资源服务加入允许目录白名单（`ALLOWED_STATIC_DIRS`）与敏感文件后缀拦截（`BLOCKED_STATIC_EXTS`，阻止外部直接访问 `.sqlite`/`.mjs`/`.py`/`.bat` 等源码及数据库文件），并为全部磁盘写入操作统一加串行写锁（`withWriteLock`）防止并发写盘损坏。
  - **材质与渲染性能优化**：精简毛玻璃材质系统，移除冗余的 `materials/glass-fx.js`、`materials/glass-noise.svg` 与旧版多余材质包，保留轻量化 `glacial-light.svg` / `glacial-dark.svg` 与样式优化，降低页面重绘开销。
  - **多项小 Bug 修复**：修复历史记录/用户数据恢复时的锁定状态推断、推荐面板切换同步、布局排序与抽卡方案索引边界处理等若干细节问题。
