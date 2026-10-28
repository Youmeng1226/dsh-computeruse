# dsh-computeruse

让 **DeepSeek Harness** 里的模型像人一样用这台 Windows 电脑：先看屏幕，再动鼠标键盘，看完再动。
不是命令行代理，而是真正的「读屏 → 点击 / 输入 → 再看一眼」循环。

```
computer_screen  →  看（返回屏幕图像 + 坐标映射）
computer_act     →  动（移动 / 点击 / 拖拽 / 滚轮 / 输入 / 按键 / 窗口 / 启动程序）
                     ↓ 默认自动附带一张动作后的新截图
```

外加两样东西：

- **配置面板**：DSH 页面右下角的「电脑操控」按钮，勾选框直接改运行时行为，存盘即生效。
- **屏幕 HUD**：屏幕上方一条点击穿透的置顶横条，实时显示模型正在做什么。

## 它怎么工作

| 环节 | 实现 | 代价 |
| --- | --- | --- |
| 抓屏 | `user32!GetDC` + `gdi32!BitBlt` + `GetDIBits`，进程级 per-monitor-v2 DPI 感知 | ~60 ms（2560×1440） |
| 坐标 | 统一虚拟桌面像素；截图返回 `view → screen` 的精确换算 | 0 |
| 鼠标 | `SetCursorPos` + `mouse_event`，缓动轨迹 + 随机按压时长 | 每动作 ~0.1–0.4 s |
| 键盘 | `keybd_event`（含 `KEYEVENTF_UNICODE`，中文/emoji 直打） | 每键 ~10 ms |
| 中文输入 | 默认走剪贴板粘贴（`Ctrl+V`），并自动还原原剪贴板 | 1–2 s，取决于剪贴板后端 |
| 窗口 | `EnumWindows` + `GetWindowTextW/GetWindowRect/QueryFullProcessImageNameW` | ~5 ms |
| 关闭/激活 | `PostMessage(WM_CLOSE)` / `SetForegroundWindow`→`SwitchToThisWindow` | ~0.2 s |
| HUD | 常驻 PowerShell WinForms 窗体：无边框、`TopMost`、`WS_EX_TRANSPARENT` 点击穿透、`WS_EX_NOACTIVATE` 不抢焦点 | 状态更新是一次小文件写 |
| 配置面板 | 客户端插件（`client.js`）挂在 `shell.overlay` 槽位，走 `/computeruse/*` HTTP | 轮询 1 s |

FFI 全走 `koffi`，图像编码走 `sharp`——两者都由 DSH 运行时自带，插件本身零安装依赖。
HUD 之所以用 PowerShell 而不是 Electron 窗口：桌面 shell 把 runtime 跑在**子进程**里，那里拿不到 `BrowserWindow`。

## 安装

前提：Windows 10/11 + DeepSeek Harness 桌面版（`~/.dsh/profiles/<profile>/` 那一套 profile 机制）。

1. 把仓库克隆/解压到任意目录，例如 `%USERPROFILE%\dsh-plugins\dsh-computeruse`。
2. 编辑 `~/.dsh/profiles/<profile>/package.json`：

   ```json
   {
     "dependencies": {
       "dsh-computeruse": "link:C:/Users/<you>/dsh-plugins/dsh-computeruse"
     },
     "dsh": {
       "profile": {
         "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-computeruse"]
       }
     }
   }
   ```

   `link:` 指向本地目录，改代码不用重装；也可以用 `file:` 指向 tarball。

3. 安装并重启：

   ```powershell
   dsh plugin --profile <profile> install
   powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\restart-dsh.ps1
   ```

4. 打开 DSH 页面，右下角出现「电脑操控」按钮即成功；工具列表里会有 `computer_screen` / `computer_act`。

**卸载**：把 `dsh-computeruse` 从 `bundles` 里删掉，再 `dsh plugin --profile <profile> install` 并重启。
配置文件留在 `~/.dsh/computeruse/`，可以手动删。

**依赖**：不需要 `npm install`。插件复用 DSH 运行时自带的 `koffi`（Win32 FFI）和 `sharp`（图像编码），
运行时按 `resources/app/dsh/node_modules` → `app.asar.unpacked` → 可执行文件同级 `resources` 的顺序查找。

## 配置面板

DSH 页面右下角固定一个「电脑操控」胶囊按钮（浅色主题），点开是面板：

- **运行状态**：正在执行什么、屏幕分辨率、DPI、配置文件路径
- **总开关**：启用 / 只读模式 / 演练模式
- **屏幕 HUD**：开关、位置、字号、不透明度、宽度、完成后停留时长、HUD 自检、隐藏
- **动作习惯**：拟人化、点击前先移动、粘贴后还原剪贴板、动作间隔
- **读屏**：动作后自动截图、默认缩放、最长边、格式、JPEG 质量
- **截图文件**：自动删除旧截图、保留张数、保留小时、当前占用、立即清理
- **记录**：是否写 `actions.jsonl`，以及最近 8 条动作回放

按钮可以拖着放：按住拖到任意位置，松手吸附最近边缘；位置存进 `localStorage`（键 `dsh-computeruse.badge.pos`），刷新和重启都保留；窗口变小时自动收回可视区；面板跟着按钮走（上半屏向下展开，下半屏向上展开）；面板底部「按钮回到右下角」一键复位。

改动即时落盘（`~/.dsh/computeruse/config.json`），**不用重启**：工具每次执行都读最新配置。
只有 HUD 的几何参数（位置/字号/宽度/不透明度/开关）会触发覆盖层进程重启。

## 屏幕 HUD

屏幕上方一条圆角横条：

```
[AI] 点击（612, 38）
[AI] 输入 5 个字          ← 进行中：青色徽章
[AI] 完成 · clicked left button x1 …   ← 完成：绿色，2.5s 后淡出
[AI] 失败 · no visible window matches … ← 出错：红色
```

- 徽章颜色即状态：青=进行中、黄=动作、绿=完成、红=失败
- 点击穿透，不会挡住操作；不进 Alt+Tab；不抢焦点（全屏游戏也不会被打断）
- 由 `scripts/hud-overlay.ps1` 渲染，宿主通过 `~/.dsh/computeruse/hud-state.json` 驱动

### 页面顶部状态条

DSH 页面里还有一条同源信息（`shell.overlay` 渲染，跟着页面走而非屏幕）：

- **只在执行中显示**；动作结束 3 秒后自动消失，空闲时完全不占位置
- 文案是中文动作描述（`点击（612, 38）`），不是工具执行的英文摘要
- 面板里「页面顶部状态条」可以整条关掉（存 `localStorage`，键 `dsh-computeruse.strip.hidden`）
- 不想看任何提示时，关它 + 关「在屏幕上方显示操作文字」，插件照常工作

## 配置项

| 键 | 类型 | 默认 | 含义 |
| --- | --- | --- | --- |
| `enabled` | bool | `true` | 总开关，关掉后两个工具都拒绝执行 |
| `readonly` | bool | `false` | 只读：只允许看屏，禁止一切点击输入 |
| `dryRun` | bool | `false` | 演练：照常读屏并显示动作，但不真的动鼠标键盘 |
| `humanize` | bool | `true` | 鼠标缓动轨迹 + 随机按压时长 |
| `observeByDefault` | bool | `true` | 动作后自动回一张截图 |
| `defaultScale` | 0.1–1 | `0.5` | 默认截图缩放 |
| `format` | `png`/`jpeg` | `png` | 自动截图的编码 |
| `jpegQuality` | 40–95 | `82` | JPEG 质量 |
| `maxViewEdge` | px | `1600` | 单帧最长边 |
| `moveBeforeClick` | bool | `true` | 点击前先移动光标（hover 菜单需要） |
| `restoreClipboard` | bool | `true` | 粘贴后还原剪贴板 |
| `actionDelayMs` | ms | `120` | 两次动作之间的最小停顿 |
| `logActions` | bool | `true` | 写 `~/.dsh/computeruse/actions.jsonl` |
| `shots.autoClean` | bool | `true` | 每次截图后自动删除超量的旧截图 |
| `shots.keepCount` | 10–5000 | `200` | 只保留最近 N 张 |
| `shots.keepHours` | 0–720 | `0` | 超过这个小时数的一并删除，`0` = 不按时间 |
| `hud.enabled` | bool | `true` | 显示屏幕 HUD |
| `hud.position` | enum | `top-center` | `top-center`/`top-left`/`bottom-center`/`bottom-left` |
| `hud.fontSize` | 10–28 | `15` | 字号 |
| `hud.opacity` | 0.3–1 | `0.94` | 不透明度 |
| `hud.width` | 420–1800 | `880` | 横条宽度 |
| `hud.lingerMs` | 400–15000 | `2500` | 完成后停留时长 |

## HTTP 端点（同源，给面板用）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/computeruse/status` | 配置 + 当前动作 + 最近 40 条记录 + 截图占用 + 屏幕信息 |
| `POST` | `/computeruse/config` | `{ patch }` 合并保存；或 `{ action: "reset" \| "hud-test" \| "hud-hide" \| "clean-shots" }` |
| `POST` | `/computeruse/hud` | `{ text, level }` 手动写一行 HUD |
| `GET` | `/computeruse/log?limit=50` | 只取动作记录 |

## 工具

### `computer_screen` — 看

| 参数 | 说明 |
| --- | --- |
| `target` | `screen`（整个虚拟桌面，默认）/ `focus`（前台窗口）/ `window`（按标题匹配） |
| `window` | `target=window` 时的标题片段或 hwnd |
| `region` | 屏幕像素裁剪 `{x,y,width,height}`（`target=screen`） |
| `scale` | 0.1–1 缩放，默认取配置里的 `defaultScale` |
| `format` | `png` / `jpeg`，默认取配置 |
| `annotateCursor` | 在鼠标位置画一个青色圆环 |
| `grid` | 叠加坐标网格，每 N 屏幕像素一条线并标注**屏幕坐标数字**（传 `1` 用默认 100px）。点小目标前必用，把"目测"变成"读数" |
| `save` | 额外存一份到 `~/.dsh/computeruse/shots` |
| `listWindows` | 附带可见窗口清单（标题 / hwnd / 尺寸 / 位置 / 进程） |

### `computer_act` — 动

| 分类 | action | 关键参数 |
| --- | --- | --- |
| 鼠标 | `move` / `click` / `double_click` / `right_click` / `middle_click` | `x,y,space,button,clicks` |
| 拖拽 | `drag` | `x,y,to_x,to_y` |
| 滚轮 | `scroll` | `dy`（正=下）、`dx`（正=右） |
| 文字 | `type` | `text`、`mode=paste|keys`、`restore_clipboard` |
| 按键 | `key` | `keys="ctrl+shift+esc"`、`repeat` |
| 启动 | `launch` | `name="notepad"`、`mode=run|start_menu` |
| 等待 | `wait` | `seconds`，或省略则等画面变化（`timeout` 默认 12 s） |
| 剪贴板 | `clipboard_read` / `clipboard_write` | `text` |
| 窗口 | `window_activate` / `window_close` / `window_minimize` / `window_maximize` / `window_restore` | `name`（标题片段） |

## 坐标规则（重要）

- `computer_act` 的 `x/y` 默认是**最近一次截图里的图像像素**（`space="view"`）。
- 换算：`screen_x = originX + view_x / scale`。
- 每个动作后的自动截图**沿用当前视口的原点与缩放**，所以同一轮操作里坐标始终稳定；
  想换视野就重新 `computer_screen`（例如换用 `region` + `scale=1` 放大局部）。
- 绝对屏幕像素：显式 `space="screen"`。

## 用法示例（模型视角）

```
computer_screen { scale: 0.5 }                       ← 看整屏
computer_act    { action: "click", x: 612, y: 38 }   ← 点浏览器地址栏
computer_act    { action: "type", text: "example.com" }
computer_act    { action: "key", keys: "enter" }
computer_screen { region: { x: 0, y: 0, width: 900, height: 300 }, scale: 1 }   ← 放大看结果
```

## 注意事项

- 全屏独占的游戏画面可能抓不到（DWM 独占覆盖层）；窗口化/无边框通常正常。
- UAC 提权对话框是安全桌面，普通权限注入不进去——需要用户手动确认。
- `launch` 走 `Win+R`（确定性最高）；`mode="start_menu"` 走开始菜单搜索，第一个结果未必是目标程序。
- 已存在的程序（如 Windows 11 记事本）可能被重新激活而不是新开窗口，动作前先看一眼截图。
- HUD 覆盖层是一个常驻 PowerShell 进程（约 50 MB）；关掉 `hud.enabled` 后它会在下次重启时消失。
- 每步自动截图会消耗图像 token（单图按模型侧上限计费），不需要时用 `observe: false` 或关掉面板里的开关。

## 目录

```
lib/index.js         插件入口：装配 store / hud / activity / routes / tools
lib/tools.js         两个工具的 schema 与执行（读实时配置、写 HUD 与日志）
lib/native.js        Win32 FFI：抓屏 / 输入 / 窗口 / 进程
lib/screen.js        抓取、缩放、编码、视口映射
lib/clipboard.js     剪贴板三后端（Electron → PowerShell）
lib/config-store.js  config.json 读写、归一化、订阅
lib/shots.js         截图目录清理（按张数 / 时间，带节流）
lib/hud.js           HUD 进程管理与状态文件
lib/activity.js      当前动作 + 最近记录 + JSONL
lib/routes.js        /computeruse/* HTTP 端点
lib/prompt.js        系统提示段文本
client.js            Web 配置面板（shell.overlay 槽位，零构建）
scripts/hud-overlay.ps1  HUD 覆盖层（WinForms）
tests/smoke.mjs      静态自检：schema 合规 + 注册行为（不碰桌面）
tools/restart-dsh.ps1  重启 DSH
```

## 自检

在插件目录下用 DSH 自带的 Node 运行时跑静态检查（只读，不碰桌面、不注入输入）：

```powershell
cd <插件目录>
$env:ELECTRON_RUN_AS_NODE = 1
& "<DSH 安装目录>\DeepSeek Harness.exe" tests\smoke.mjs
```

检查项：两个工具的注册名、`shell.overlay` 提示段、参数/输出 schema 是否被 harness 的
`assertSupportedJsonSchema` 接受、必填与枚举校验、render 是否产出文本块。
