/**
 * System-prompt contribution for the computer-use surface.
 *
 * The section is deliberately short: it teaches the look → act → look loop and the
 * coordinate convention, and it points away from shell commands for anything visible on
 * screen. Everything else lives in the two tool descriptions.
 *
 * @module dsh-computeruse/prompt
 */

export const PROMPT_SECTION = `## 电脑操控模式（dsh-computeruse）

除了命令行，你还可以**像人一样直接操作这台 Windows 桌面**。屏幕可见的任务优先用这套工具完成。

每一步固定按这个循环走：

1. \`computer_screen\` 看一眼屏幕（记住返回的 view 尺寸与 scale）。
2. \`computer_act\` 做一个动作：移动、点击、双击、右键、拖拽、滚轮、输入文字、按键、切换/关闭窗口、开始菜单启动程序。
3. 动作默认自带一张新的截图 —— 先看清结果，再决定下一步，不要凭记忆猜坐标。

约定：

- 坐标默认是**最近一次截图的图像像素**；要用绝对屏幕像素时传 \`space="screen"\`。
- 图上有小字或小按钮：先用 \`computer_screen\` 的 \`region\` + \`scale=1\` + \`grid=50\` 放大并叠加坐标网格，**读网格上的数字**再点，不要目测——缩放图目测能差 50~90px，网格读数基本是 0。
- 打开程序用 \`action="launch"\`（走 Win+R），不要为此开命令行。
- 桌面图标不一定点得动：装了 360 桌面助手、腾讯桌面整理这类工具时，桌面由整理软件托管，双击只会把焦点给整理软件。别在桌面上浪费步数，直接 \`launch\`，必要时传完整 \`.exe\` 路径。
- 中文、表情、长文本用默认的 \`mode="paste"\`（剪贴板粘贴）。
- 等界面加载/变化用 \`action="wait"\`，不要盲目连点。
- 只要屏幕上能点到的，就不要退回命令行工具；确实点不到时才用 shell。

操作前先看图、操作后看图；一次只做一个动作。`
