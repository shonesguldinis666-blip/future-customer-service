-- 未来客服 · 一键发送脚本（Mac 本地 AppleScript）
-- ============================================================
-- 用法：先看一眼飞鸽里的草稿，觉得行，按一下你设好的快捷键，
-- 脚本依次做三件事：Alt+C（让插件把当前草稿写进剪贴板）
-- → Cmd+V（粘贴到飞鸽输入框）→ 回车（发送）。
-- 全程不用鼠标，一条消息三秒左右。
--
-- 前置条件（缺一不可）：
-- 1. 插件已打上“复制草稿”补丁（见《复制粘贴一键发送-设计说明.md》，
--    在 content.js 里加 Alt+C 监听 + 复制按钮）。没打补丁时 Alt+C
--    什么都不会发生，脚本会靠下面的剪贴板比对发现并停住，
--    不会把旧内容发出去了。
-- 2. Chrome 在最前面，飞鸽会话已打开，输入框已点中（光标在里面）。
-- 3. 已在“快捷指令”里给这个脚本设好快捷键，并给了辅助功能权限。
--
-- 安全护栏（写死在脚本里，删掉就等于拆掉刹车）：
-- - 按 Alt+C 前后各读一次剪贴板：没变或为空 = 复制失败，
--   立刻停住，不粘贴、不发送，并弹通知告诉你。
-- - 不是 Chrome 在最前面时直接停住。
-- - 只在你按快捷键的那一刻跑一次，不监听、不轮询、不自动触发。
--
-- 测试模式：第一次用时，先把下面的 sendAfterPaste 改成 false，
-- 脚本只粘贴不发送，你亲眼确认粘贴的内容就是那条草稿，
-- 再改回 true。改回 true 之前，它和“只粘贴、你自己按回车”没区别。
-- ============================================================

property sendAfterPaste : true -- true = 粘贴后按回车发送；false = 只粘贴不发送（先用这个测）
property copyWaitSeconds : 0.6 -- 按 Alt+C 后等插件写剪贴板的时间
property pasteWaitSeconds : 0.5 -- 粘贴后等输入框上字的时间

on run
	try
		set oldClipboard to my safeClipboard()
	on error
		set oldClipboard to ""
	end try

	tell application "System Events"
		-- 护栏 1：必须 Chrome 在最前面，否则停住
		set frontAppName to name of first application process whose frontmost is true
		if frontAppName is not "Google Chrome" then
			my notifyUser("已停止", "Chrome 不在最前面，先点开飞鸽窗口再按快捷键。")
			return
		end if

		-- 第 1 步：Alt+C，让插件把当前草稿写进剪贴板
		-- （按键本身就是一次用户手势，浏览器不会拦剪贴板写入）
		key code 8 using {option down}
		delay copyWaitSeconds
	end tell

	-- 护栏 2：剪贴板没变或为空 = 复制失败，立刻停住，绝不粘贴发送
	try
		set newClipboard to my safeClipboard()
	on error
		set newClipboard to ""
	end try
	if newClipboard is "" or newClipboard is equal to oldClipboard then
		my notifyUser("复制失败，已停止", "草稿没写进剪贴板。先确认插件已打复制补丁、草稿已生成，再重试。旧内容没有发出。")
		beep
		return
	end if

	tell application "System Events"
		-- 第 2 步：粘贴到飞鸽输入框（输入框须已点中）
		keystroke "v" using {command down}
		delay pasteWaitSeconds

		-- 第 3 步：发送（测试模式下跳过，你自己按回车）
		if sendAfterPaste is true then
			key code 36 -- 回车
		end if
	end tell

	if sendAfterPaste is false then
		my notifyUser("已粘贴，未发送", "测试模式：内容已粘贴在输入框里，确认无误后自己按回车。")
	end if
end run

-- 读剪贴板里的文字；剪贴板不是文字时返回 ""，不报错
on safeClipboard()
	try
		return (the clipboard as text)
	on error
		return ""
	end try
end safeClipboard

on notifyUser(titleText, bodyText)
	try
		display notification bodyText with title titleText subtitle "未来客服"
	on error
		-- 通知被关掉也不影响主流程
	end try
end notifyUser
