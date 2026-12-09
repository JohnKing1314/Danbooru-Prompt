@echo off
chcp 65001 >nul
title Danbooru Prompt V1.1 本地标签库同步服务
cd /d "%~dp0"
echo ================================================================
echo   [Danbooru Prompt V1.1] 正在启动本地模块化同步服务...
echo   提示：请保持此黑色窗口开启，关闭窗口将停止文件夹实时写入同步。
echo ================================================================
set AUTO_OPEN_BROWSER=1
set HAS_LEGACY_NODE=0
where node >nul 2>nul
if errorlevel 1 goto :try_python
node -e "const p=process.versions.node.split('.').map(Number);process.exit((p[0]>22||(p[0]===22&&p[1]>=5))?0:1)" >nul 2>nul
if errorlevel 1 goto :legacy_node
echo [启动引擎] 检测到 Node.js 22.5+，正在启动零依赖本地服务 ^(SQLite 全量引擎^)...
node "%~dp0tag-server.mjs"
goto :end

:legacy_node
set HAS_LEGACY_NODE=1
echo [提示] 检测到旧版 Node.js ^(低于 22.5，不支持内置 node:sqlite^)，优先尝试 Python 3 服务...

:try_python
where python >nul 2>nul
if errorlevel 1 goto :try_py
python -c "import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)" >nul 2>nul
if errorlevel 1 goto :try_py
echo [启动引擎] 正在使用 Python 3 本地服务启动 ^(SQLite 全量引擎^)...
python "%~dp0script\tag_server.py"
goto :end

:try_py
where py >nul 2>nul
if errorlevel 1 goto :fallback_legacy_or_static
echo [启动引擎] 正在使用 Python Launcher ^(py -3^) 启动本地服务...
py -3 "%~dp0script\tag_server.py"
goto :end

:fallback_legacy_or_static
if "%HAS_LEGACY_NODE%"=="1" (
    echo [提示] 未检测到 Python 3，回退使用当前旧版 Node.js 启动服务 ^(JS 兜底模式^)...
    node "%~dp0tag-server.mjs"
    goto :end
)
echo [提示] 未检测到 Node.js 或 Python，将以纯静态离线模式打开网页...
if exist "%~dp0danbooru_prompt.html" (
    start "" "%~dp0danbooru_prompt.html"
) else (
    echo [错误] 未找到 Node.js 或 Python 环境，请安装 Node.js ^(推荐 22.5+^) 或 Python 3 后重试。
    pause
)
:end
if errorlevel 1 (
    echo.
    echo [异常退出] 服务未能正常启动，请检查上方报错信息。
    pause
)
