window.__ModuleLoader__.load({ id: "dsh-computeruse", factory: (require) => {

	var module = { exports: {} };
	var exports = module.exports;
	Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

	const react = require("react");
	const h = react.createElement;
	const { useState, useEffect, useCallback, useRef } = react;

	const name = "dsh-computeruse";
	const inject = ["slots"];
	const API = "/computeruse";

	/* ------------------------------------------------------------------ utils */

	function apiUrl(path) {
		try { return new URL(path, window.location.origin).toString(); } catch { return path; }
	}

	async function apiJson(path, init) {
		const response = await fetch(apiUrl(path), Object.assign({ cache: "no-store", credentials: "same-origin" }, init || {}));
		const text = await response.text();
		let data = null;
		try { data = text ? JSON.parse(text) : null; } catch { throw new Error(response.status + " 非 JSON 响应"); }
		if (!response.ok) throw new Error((data && (data.error || data.message)) || (response.status + " " + response.statusText));
		return data;
	}

	function post(body) {
		return apiJson(API + "/config", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
	}

	function Portal(props) {
		const [host, setHost] = useState(null);
		useEffect(() => { if (typeof document !== "undefined") setHost(document.body); }, []);
		if (!host) return null;
		try {
			const rd = require("react-dom");
			if (rd && typeof rd.createPortal === "function") return rd.createPortal(props.children, host);
		} catch { /* react-dom 未暴露时退回原位渲染 */ }
		return props.children;
	}

	/* ------------------------------------------------------------- badge place */

	const POS_KEY = "dsh-computeruse.badge.pos";
	const BADGE_MARGIN = 8;
	const BADGE_W = 112;
	const BADGE_H = 38;
	const SNAP = 14;

	function readSavedPos() {
		try {
			const raw = window.localStorage.getItem(POS_KEY);
			if (!raw) return null;
			const parsed = JSON.parse(raw);
			if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) return { x: parsed.x, y: parsed.y };
		} catch { /* 隐私模式或坏数据 */ }
		return null;
	}

	function writeSavedPos(pos) {
		try {
			if (pos) window.localStorage.setItem(POS_KEY, JSON.stringify(pos));
			else window.localStorage.removeItem(POS_KEY);
		} catch { /* ignore */ }
	}

	/** Keep the badge fully on screen, snapping to whichever edge it is close to. */
	function clampPos(pos, size) {
		const width = (size && size.w) || BADGE_W;
		const height = (size && size.h) || BADGE_H;
		const vw = window.innerWidth || 1280;
		const vh = window.innerHeight || 800;
		let x = Math.min(Math.max(BADGE_MARGIN, pos.x), Math.max(BADGE_MARGIN, vw - width - BADGE_MARGIN));
		let y = Math.min(Math.max(BADGE_MARGIN, pos.y), Math.max(BADGE_MARGIN, vh - height - BADGE_MARGIN));
		if (x - BADGE_MARGIN < SNAP) x = BADGE_MARGIN;
		if (vw - (x + width) - BADGE_MARGIN < SNAP) x = vw - width - BADGE_MARGIN;
		if (y - BADGE_MARGIN < SNAP) y = BADGE_MARGIN;
		if (vh - (y + height) - BADGE_MARGIN < SNAP) y = vh - height - BADGE_MARGIN;
		return { x: Math.round(x), y: Math.round(y) };
	}

	/* ------------------------------------------------------------------ theme */

	const C = {
		panel: "#ffffff",
		panelSoft: "#f4f6fa",
		line: "#e2e7f0",
		text: "#151a23",
		dim: "#6b7482",
		accent: "#0b7bd4",
		accentSoft: "#e8f2fd",
		ok: "#12864a",
		warn: "#b26b00",
		bad: "#cf2c25",
	};

	const S = {
		badge: {
			position: "fixed", right: 18, bottom: 18, zIndex: 9000,
			display: "flex", alignItems: "center", gap: 8,
			padding: "9px 14px", borderRadius: 999, cursor: "pointer",
			background: "#ffffff", color: C.text,
			border: "1px solid " + C.line, boxShadow: "0 6px 20px rgba(15,23,42,.14)",
			font: "600 13px/1 system-ui, 'Microsoft YaHei UI', sans-serif",
			userSelect: "none",
		},
		panel: {
			position: "fixed", right: 18, bottom: 68, zIndex: 9001,
			width: 396, maxHeight: "min(78vh, 760px)", overflowY: "auto",
			background: C.panel, color: C.text, border: "1px solid " + C.line,
			borderRadius: 16, boxShadow: "0 18px 48px rgba(15,23,42,.18)",
			font: "13px/1.5 system-ui, 'Microsoft YaHei UI', sans-serif",
		},
		header: {
			position: "sticky", top: 0, zIndex: 2,
			display: "flex", alignItems: "center", justifyContent: "space-between",
			padding: "13px 16px", background: C.panel,
			borderBottom: "1px solid " + C.line, borderTopLeftRadius: 16, borderTopRightRadius: 16,
		},
		section: { padding: "12px 16px", borderBottom: "1px solid " + C.line },
		sectionTitle: { color: C.dim, fontSize: 11, letterSpacing: ".08em", textTransform: "uppercase", marginBottom: 8 },
		row: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "6px 0" },
		rowLabel: { flex: 1, minWidth: 0 },
		rowHint: { color: C.dim, fontSize: 11, marginTop: 1 },
		check: { width: 17, height: 17, accentColor: C.accent, cursor: "pointer", flex: "0 0 auto" },
		select: {
			background: C.panelSoft, color: C.text, border: "1px solid " + C.line,
			borderRadius: 8, padding: "5px 8px", font: "inherit", cursor: "pointer",
		},
		input: {
			width: 74, background: C.panelSoft, color: C.text, border: "1px solid " + C.line,
			borderRadius: 8, padding: "5px 8px", font: "inherit", textAlign: "right",
		},
		range: { width: 132, accentColor: C.accent, cursor: "pointer" },
		btn: {
			background: C.panelSoft, color: C.text, border: "1px solid " + C.line,
			borderRadius: 9, padding: "7px 12px", font: "600 12px/1 system-ui, sans-serif", cursor: "pointer",
		},
		btnAccent: {
			background: C.accent, color: "#ffffff", border: "1px solid " + C.accent,
			borderRadius: 9, padding: "7px 12px", font: "700 12px/1 system-ui, sans-serif", cursor: "pointer",
		},
		statusStrip: {
			position: "fixed", top: 10, left: "50%", transform: "translateX(-50%)", zIndex: 9100,
			display: "flex", alignItems: "center", gap: 10, maxWidth: "72vw",
			padding: "9px 16px", borderRadius: 999,
			background: "rgba(255,255,255,.95)", color: C.text,
			border: "1px solid " + C.line, boxShadow: "0 8px 24px rgba(15,23,42,.12)",
			font: "600 13px/1.2 system-ui, 'Microsoft YaHei UI', sans-serif",
			pointerEvents: "none",
		},
		dot: { width: 8, height: 8, borderRadius: 999, flex: "0 0 auto" },
		mono: { font: "11px/1.45 ui-monospace, Consolas, monospace", color: C.dim, whiteSpace: "pre-wrap", wordBreak: "break-all" },
	};

	/* ------------------------------------------------------------- error guard */

	const ReactComponent = react.Component;
	const OverlayBoundary =
		typeof ReactComponent === "function"
			? class OverlayBoundary extends ReactComponent {
				constructor(props) {
					super(props);
					this.state = { failed: false };
				}
				static getDerivedStateFromError() {
					return { failed: true };
				}
				componentDidCatch(error) {
					try {
						console.warn("[dsh-computeruse] overlay crashed:", error);
					} catch { /* ignore */ }
				}
				render() {
					return this.state.failed ? null : this.props.children;
				}
			}
			: null;

	/** Render children, or nothing when that subtree throws — one widget must not hide the other. */
	function Safe(props) {
		return OverlayBoundary ? h(OverlayBoundary, null, props.children) : props.children;
	}

	/* ------------------------------------------------------------------ state */

	/** Human-readable byte size for the screenshot folder readout. */
	function formatBytes(bytes) {
		if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
		const units = ["B", "KB", "MB", "GB"];
		let value = bytes;
		let index = 0;
		while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1; }
		return (index === 0 || value >= 10 ? value.toFixed(0) : value.toFixed(1)) + " " + units[index];
	}

	function useSnapshot(pollMs) {
		const [data, setData] = useState(null);
		const [error, setError] = useState("");
		useEffect(() => {
			let dead = false;
			let timer;
			const tick = async () => {
				try {
					const next = await apiJson(API + "/status");
					if (!dead) { setData(next); setError(""); }
				} catch (e) {
					if (!dead) setError(String((e && e.message) || e));
				}
				if (!dead) timer = setTimeout(tick, pollMs);
			};
			tick();
			return () => { dead = true; if (timer) clearTimeout(timer); };
		}, [pollMs]);
		return { data, error, setData };
	}

	/* ------------------------------------------------------------- status bar */

	const STRIP_KEY = "dsh-computeruse.strip.hidden";
	const stripListeners = new Set();
	let stripHidden = false;
	try {
		stripHidden = window.localStorage.getItem(STRIP_KEY) === "1";
	} catch { /* 隐私模式 */ }

	function setStripHidden(hidden) {
		stripHidden = !!hidden;
		try {
			window.localStorage.setItem(STRIP_KEY, hidden ? "1" : "0");
		} catch { /* ignore */ }
		for (const listener of stripListeners) listener(stripHidden);
	}

	function useStripHidden() {
		const [hidden, setLocal] = useState(stripHidden);
		useEffect(() => {
			stripListeners.add(setLocal);
			return () => stripListeners.delete(setLocal);
		}, []);
		return [hidden, setStripHidden];
	}

	/** How long the finished line stays visible after an action ends. */
	const STRIP_LINGER_MS = 3000;

	function StatusStrip() {
		const { data } = useSnapshot(1200);
		const [hidden] = useStripHidden();
		// Re-render on a local clock so the strip disappears even when nothing else changes.
		const [, tick] = useState(0);
		useEffect(() => {
			const timer = setInterval(() => tick((value) => value + 1), 700);
			return () => clearInterval(timer);
		}, []);

		if (hidden || !data) return null;
		if (data.config && data.config.enabled === false) return null;

		const status = data.status || {};
		const current = status.current;
		const last = (status.entries || [])[0];
		if (!current && !last) return null;

		const finishedAt = last ? Date.parse(last.at) + Number(last.ms || 0) : 0;
		const recentlyFinished = !current && finishedAt > 0 && Date.now() - finishedAt < STRIP_LINGER_MS;
		if (!current && !recentlyFinished) return null;

		// Prefer the Chinese action lines; fall back to the English execution summary.
		const line = current ? current.text : (last.text || last.summary || "");
		if (!line) return null;
		const failed = !current && last && last.ok === false;
		const color = current ? C.accent : failed ? C.bad : C.ok;

		return h(Portal, null,
			h("div", { style: S.statusStrip, title: "dsh-computeruse 正在做的事" },
				h("span", { style: Object.assign({}, S.dot, { background: color, boxShadow: "0 0 10px " + color }) }),
				h("span", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, line),
				!current && last ? h("span", { style: { color: C.dim, fontSize: 11, fontWeight: 500 } }, last.ms + "ms") : null,
			),
		);
	}

	/* ----------------------------------------------------------------- fields */

	function Toggle(props) {
		return h("div", { style: S.row },
			h("div", { style: S.rowLabel },
				h("div", null, props.label),
				props.hint ? h("div", { style: S.rowHint }, props.hint) : null,
			),
			h("input", {
				type: "checkbox",
				style: S.check,
				checked: !!props.value,
				onChange: (e) => props.onChange(e.target.checked),
			}),
		);
	}

	/**
	 * Numeric row that saves as you type: a 700 ms debounce after the last keystroke commits,
	 * and blur / Enter commit immediately. Values are clamped to the field's own range before
	 * they are sent, so the panel never shows a number the host silently rewrote.
	 */
	function NumberField(props) {
		const [draft, setDraft] = useState(String(props.value ?? ""));
		const dirty = useRef(false);

		useEffect(() => {
			if (!dirty.current) setDraft(String(props.value ?? ""));
		}, [props.value]);

		const commit = useCallback((raw) => {
			dirty.current = false;
			const numeric = Number(raw);
			if (raw === "" || raw === "-" || !Number.isFinite(numeric)) {
				setDraft(String(props.value ?? ""));
				return;
			}
			const low = typeof props.min === "number" ? props.min : -Infinity;
			const high = typeof props.max === "number" ? props.max : Infinity;
			const clamped = Math.min(high, Math.max(low, numeric));
			if (clamped !== numeric) setDraft(String(clamped));
			if (clamped !== props.value) props.onChange(clamped);
		}, [props.value, props.min, props.max, props.onChange]);

		useEffect(() => {
			if (!dirty.current) return undefined;
			const timer = setTimeout(() => commit(draft), 700);
			return () => clearTimeout(timer);
		}, [draft, commit]);

		return h("div", { style: S.row },
			h("div", { style: S.rowLabel },
				h("div", null, props.label),
				props.hint ? h("div", { style: S.rowHint }, props.hint) : null,
			),
			h("input", {
				type: "number", style: S.input, value: draft,
				min: props.min, max: props.max, step: props.step || 1,
				onChange: (e) => { dirty.current = true; setDraft(e.target.value); },
				onBlur: () => commit(draft),
				onKeyDown: (e) => { if (e.key === "Enter") commit(draft); },
			}),
		);
	}

	function Slider(props) {
		return h("div", { style: S.row },
			h("div", { style: S.rowLabel },
				h("div", null, props.label),
				props.hint ? h("div", { style: S.rowHint }, props.hint) : null,
			),
			h("input", {
				type: "range", style: S.range, min: props.min, max: props.max, step: props.step,
				value: props.value, onChange: (e) => props.onChange(Number(e.target.value)),
			}),
			h("span", { style: { width: 44, textAlign: "right", color: C.dim, fontSize: 12 } }, props.format ? props.format(props.value) : props.value),
		);
	}

	function SelectField(props) {
		return h("div", { style: S.row },
			h("div", { style: S.rowLabel }, h("div", null, props.label)),
			h("select", {
				style: S.select, value: props.value,
				onChange: (e) => props.onChange(e.target.value),
			}, props.options.map((option) => h("option", { key: option.value, value: option.value }, option.label))),
		);
	}

	/* ------------------------------------------------------------------ panel */

	/**
	 * Place the panel next to the badge: below it when the badge sits in the upper half,
	 * above it otherwise, clamped to the viewport.
	 * @param {{x:number,y:number,w:number,h:number}|undefined} anchor - badge rectangle in viewport pixels.
	 * @returns {Record<string, any>} absolute styles for the panel.
	 */
	function panelPlacement(anchor) {
		const width = 396;
		const gap = 10;
		const margin = 8;
		const vw = window.innerWidth || 1280;
		const vh = window.innerHeight || 800;
		if (!anchor) return { right: 18, bottom: 68 };
		const left = Math.min(Math.max(margin, anchor.x + anchor.w - width), Math.max(margin, vw - width - margin));
		if (anchor.y + anchor.h + gap < vh * 0.45) {
			return { left, top: anchor.y + anchor.h + gap, bottom: "auto", right: "auto" };
		}
		return { left, bottom: Math.max(margin, vh - anchor.y + gap), top: "auto", right: "auto" };
	}

	function Panel(props) {
		const { data, error, setData } = useSnapshot(props.open ? 900 : 4000);
		const [note, setNote] = useState("");
		const busyRef = useRef(false);
		const queueRef = useRef([]);
		// Every hook must run before the early return below, or React unmounts the whole slot.
		const [stripOff, setStripOff] = useStripHidden();
		const placement = panelPlacement(props.anchor);
		const panelStyle = Object.assign({}, S.panel, placement);

		// Changes are queued, not dropped: a burst of edits resolves in order and the last one wins.
		const patch = useCallback(async (body, label) => {
			queueRef.current.push({ body, label });
			if (busyRef.current) return;
			busyRef.current = true;
			try {
				while (queueRef.current.length > 0) {
					const job = queueRef.current.shift();
					const next = await post(job.body);
					setData(next);
					setNote(job.label || "已保存");
					setTimeout(() => setNote(""), 1800);
				}
			} catch (e) {
				queueRef.current.length = 0;
				setNote("保存失败：" + String((e && e.message) || e));
			} finally {
				busyRef.current = false;
			}
		}, [setData]);

		if (!data) {
			return h("div", { style: panelStyle },
				h("div", { style: S.header }, h("strong", null, "电脑操控 · dsh-computeruse"), h("span", { style: { color: C.dim } }, "…")),
				h("div", { style: S.section }, h("div", { style: S.mono }, error || "正在读取配置…")),
			);
		}

		const cfg = data.config || {};
		const hudCfg = cfg.hud || {};
		const shotsCfg = cfg.shots || {};
		const shotsStat = data.shots || { count: 0, bytes: 0 };
		const set = (key, value) => patch({ patch: { [key]: value } }, "已保存 · " + key + " = " + value);
		const setHud = (key, value) => patch({ patch: { hud: { [key]: value } } }, "已保存 · " + key + " = " + value);
		const setShots = (key, value) => patch({ patch: { shots: { [key]: value } } }, "已保存 · " + key + " = " + value);
		const entries = (data.status && data.status.entries) || [];
		const desktop = data.desktop || {};

		return h("div", { style: panelStyle },
			h("div", { style: S.header },
				h("div", null,
					h("strong", { style: { fontSize: 14 } }, "电脑操控"),
					h("span", { style: { color: C.dim, fontSize: 11, marginLeft: 8 } }, "dsh-computeruse"),
				),
				h("div", { style: { display: "flex", gap: 8, alignItems: "center" } },
					note ? h("span", { style: { color: note.indexOf("失败") === 0 || note.indexOf("保存失败") === 0 ? C.bad : C.accent, fontSize: 11 } }, note) : null,
					h("button", { style: S.btn, onClick: props.onClose }, "收起"),
				),
			),

			h("div", { style: S.section },
				h("div", { style: S.sectionTitle }, "运行状态"),
				h("div", { style: S.mono },
					(data.status && data.status.busy ? "● 正在执行：" + data.status.current.text : "○ 空闲") + "\n" +
					"屏幕 " + (desktop.screen ? desktop.screen.width + "×" + desktop.screen.height : "?") +
					" · DPI " + (desktop.dpi || "?") + "\n" +
					"配置文件 ~/.dsh/computeruse/config.json",
				),
			),

			h("div", { style: S.section },
				h("div", { style: S.sectionTitle }, "总开关"),
				h(Toggle, { label: "启用电脑操控", hint: "关闭后两个工具会拒绝执行", value: cfg.enabled, onChange: (v) => set("enabled", v) }),
				h(Toggle, { label: "只读模式", hint: "只允许看屏幕，禁止一切点击和输入", value: cfg.readonly, onChange: (v) => set("readonly", v) }),
				h(Toggle, { label: "演练模式", hint: "照常读屏并显示动作，但不真的动鼠标键盘", value: cfg.dryRun, onChange: (v) => set("dryRun", v) }),
			),

			h("div", { style: S.section },
				h("div", { style: S.sectionTitle }, "屏幕 HUD"),
				h(Toggle, { label: "在屏幕上方显示操作文字", hint: "置顶、点击穿透，切到任何窗口都看得见", value: hudCfg.enabled, onChange: (v) => setHud("enabled", v) }),
				h(SelectField, {
					label: "位置", value: hudCfg.position,
					options: [
						{ value: "top-center", label: "顶部居中" },
						{ value: "top-left", label: "顶部左侧" },
						{ value: "bottom-center", label: "底部居中" },
						{ value: "bottom-left", label: "底部左侧" },
					],
					onChange: (v) => setHud("position", v),
				}),
				h(Slider, { label: "字号", min: 10, max: 28, step: 1, value: hudCfg.fontSize, onChange: (v) => setHud("fontSize", v), format: (v) => v + "px" }),
				h(Slider, { label: "不透明度", min: 0.3, max: 1, step: 0.02, value: hudCfg.opacity, onChange: (v) => setHud("opacity", v), format: (v) => Math.round(v * 100) + "%" }),
				h(Slider, { label: "宽度", min: 420, max: 1800, step: 20, value: hudCfg.width, onChange: (v) => setHud("width", v), format: (v) => v + "px" }),
				h(Slider, { label: "完成后停留", min: 400, max: 12000, step: 100, value: hudCfg.lingerMs, onChange: (v) => setHud("lingerMs", v), format: (v) => (v / 1000).toFixed(1) + "s" }),
				h(Toggle, {
					label: "页面顶部状态条",
					hint: "执行时在页面顶部显示一行，结束 3 秒后自动消失",
					value: !stripOff,
					onChange: (v) => setStripOff(!v),
				}),
				h("div", { style: { display: "flex", gap: 8, marginTop: 8 } },
					h("button", { style: S.btnAccent, onClick: () => patch({ action: "hud-test" }, "已发送自检") }, "HUD 自检"),
					h("button", { style: S.btn, onClick: () => patch({ action: "hud-hide" }, "已隐藏") }, "隐藏 HUD"),
				),
			),

			h("div", { style: S.section },
				h("div", { style: S.sectionTitle }, "动作习惯"),
				h(Toggle, { label: "拟人化操作", hint: "鼠标缓动轨迹 + 随机按压时长", value: cfg.humanize, onChange: (v) => set("humanize", v) }),
				h(Toggle, { label: "点击前先移动鼠标", hint: "需要 hover 才能展开的菜单要打开", value: cfg.moveBeforeClick, onChange: (v) => set("moveBeforeClick", v) }),
				h(Toggle, { label: "粘贴后还原剪贴板", value: cfg.restoreClipboard, onChange: (v) => set("restoreClipboard", v) }),
				h(NumberField, { label: "动作间隔", hint: "两次动作之间的最小停顿（毫秒）", value: cfg.actionDelayMs, min: 0, max: 3000, step: 20, onChange: (v) => set("actionDelayMs", v) }),
			),

			h("div", { style: S.section },
				h("div", { style: S.sectionTitle }, "读屏"),
				h(Toggle, { label: "动作后自动截图", hint: "每次动作都回一张新图，模型据此决定下一步", value: cfg.observeByDefault, onChange: (v) => set("observeByDefault", v) }),
				h(Slider, { label: "默认缩放", min: 0.2, max: 1, step: 0.05, value: cfg.defaultScale, onChange: (v) => set("defaultScale", v), format: (v) => Math.round(v * 100) + "%" }),
				h(NumberField, { label: "最长边", hint: "单帧最大像素，越小越省 token", value: cfg.maxViewEdge, min: 600, max: 4000, step: 100, onChange: (v) => set("maxViewEdge", v) }),
				h(SelectField, {
					label: "格式", value: cfg.format,
					options: [{ value: "png", label: "PNG（文字最清晰）" }, { value: "jpeg", label: "JPEG（更省）" }],
					onChange: (v) => set("format", v),
				}),
				cfg.format === "jpeg" ? h(Slider, { label: "JPEG 质量", min: 40, max: 95, step: 1, value: cfg.jpegQuality, onChange: (v) => set("jpegQuality", v) }) : null,
			),

			h("div", { style: S.section },
				h("div", { style: S.sectionTitle }, "记录"),
				h(Toggle, { label: "写入操作日志", hint: "~/.dsh/computeruse/actions.jsonl", value: cfg.logActions, onChange: (v) => set("logActions", v) }),
				h("div", { style: Object.assign({}, S.mono, { marginTop: 8, maxHeight: 150, overflowY: "auto" }) },
					entries.length === 0 ? "还没有动作记录" :
						entries.slice(0, 8).map((entry) => (entry.ok === false ? "✕ " : "✓ ") + (entry.summary || entry.text) + " · " + entry.ms + "ms").join("\n"),
				),
			),

			h("div", { style: S.section },
				h("div", { style: S.sectionTitle }, "截图文件"),
				h(Toggle, {
					label: "自动删除旧截图",
					hint: "每次截图后清掉超出保留数量的临时图片",
					value: shotsCfg.autoClean,
					onChange: (v) => setShots("autoClean", v),
				}),
				h(NumberField, {
					label: "保留张数", hint: "只留最近的 N 张，输入即保存", value: shotsCfg.keepCount,
					min: 1, max: 5000, step: 1, onChange: (v) => setShots("keepCount", v),
				}),
				h(NumberField, {
					label: "保留小时", hint: "超过这个时间的也删，0 = 不按时间", value: shotsCfg.keepHours,
					min: 0, max: 720, step: 1, onChange: (v) => setShots("keepHours", v),
				}),
				h("div", { style: Object.assign({}, S.mono, { marginTop: 6 }) },
					"当前 " + shotsStat.count + " 张 · " + formatBytes(shotsStat.bytes) + " · ~/.dsh/computeruse/shots",
				),
				h("div", { style: { display: "flex", gap: 8, marginTop: 8 } },
					h("button", { style: S.btnAccent, onClick: () => patch({ action: "clean-shots" }, "已清理截图") }, "立即清理"),
				),
			),

			h("div", { style: Object.assign({}, S.section, { borderBottom: "none", display: "flex", gap: 8, flexWrap: "wrap" }) },
				h("button", { style: S.btn, onClick: () => patch({ action: "reset" }, "已恢复默认") }, "恢复默认"),
				h("button", { style: S.btn, onClick: () => window.open(apiUrl(API + "/status"), "_blank") }, "查看原始状态"),
				props.onResetPos ? h("button", { style: S.btn, onClick: props.onResetPos }, "按钮回到右下角") : null,
			),
		);
	}

	/* --------------------------------------------------------------- launcher */

	function Launcher() {
		const [open, setOpen] = useState(false);
		const [pos, setPos] = useState(() => readSavedPos());
		const [dragging, setDragging] = useState(false);
		const badgeRef = useRef(null);
		const dragRef = useRef(null);
		const posRef = useRef(pos);

		const applyPos = useCallback((next) => {
			posRef.current = next;
			setPos(next);
		}, []);

		const badgeSize = useCallback(() => {
			const node = badgeRef.current;
			return { w: node ? node.offsetWidth : BADGE_W, h: node ? node.offsetHeight : BADGE_H };
		}, []);

		// First mount: settle an unset badge into the bottom-right corner in absolute pixels, so
		// later drags and window resizes share one coordinate system.
		useEffect(() => {
			if (posRef.current) return;
			const vw = window.innerWidth || 1280;
			const vh = window.innerHeight || 800;
			const size = badgeSize();
			applyPos({ x: vw - size.w - 18, y: vh - size.h - 18 });
		}, [applyPos, badgeSize]);

		// Keep the badge reachable when the window shrinks.
		useEffect(() => {
			const onResize = () => {
				if (!posRef.current) return;
				applyPos(clampPos(posRef.current, badgeSize()));
			};
			window.addEventListener("resize", onResize);
			return () => window.removeEventListener("resize", onResize);
		}, [applyPos, badgeSize]);

		const onPointerDown = (event) => {
			if (event.button !== undefined && event.button !== 0) return;
			event.preventDefault();
			const node = event.currentTarget;
			const rect = node.getBoundingClientRect();
			dragRef.current = {
				pointerId: event.pointerId,
				offsetX: event.clientX - rect.left,
				offsetY: event.clientY - rect.top,
				startX: event.clientX,
				startY: event.clientY,
				moved: false,
			};
			try { node.setPointerCapture(event.pointerId); } catch { /* ignore */ }
			setDragging(true);
		};

		const onPointerMove = (event) => {
			const drag = dragRef.current;
			if (!drag || drag.pointerId !== event.pointerId) return;
			const dx = event.clientX - drag.startX;
			const dy = event.clientY - drag.startY;
			if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
			drag.moved = true;
			applyPos(clampPos({ x: event.clientX - drag.offsetX, y: event.clientY - drag.offsetY }, badgeSize()));
		};

		const onPointerUp = (event) => {
			const drag = dragRef.current;
			if (!drag) return;
			dragRef.current = null;
			setDragging(false);
			try { event.currentTarget.releasePointerCapture?.(drag.pointerId); } catch { /* ignore */ }
			if (drag.moved) {
				const settled = clampPos(posRef.current || { x: 0, y: 0 }, badgeSize());
				applyPos(settled);
				writeSavedPos(settled);
			} else {
				setOpen((value) => !value);
			}
		};

		const onKeyDown = (event) => {
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				setOpen((value) => !value);
			}
		};

		const resetPos = () => {
			writeSavedPos(null);
			const vw = window.innerWidth || 1280;
			const vh = window.innerHeight || 800;
			const size = badgeSize();
			applyPos({ x: vw - size.w - 18, y: vh - size.h - 18 });
		};

		const badgeStyle = Object.assign({}, S.badge, {
			left: pos ? pos.x : "auto",
			top: pos ? pos.y : "auto",
			right: pos ? "auto" : 18,
			bottom: pos ? "auto" : 18,
			cursor: dragging ? "grabbing" : "grab",
			touchAction: "none",
			transition: dragging ? "none" : "box-shadow .15s ease",
			boxShadow: dragging ? "0 14px 38px rgba(0,0,0,.6), 0 0 0 2px " + C.accent : S.badge.boxShadow,
		});

		const anchor = pos
			? { x: pos.x, y: pos.y, w: badgeSize().w, h: badgeSize().h }
			: undefined;

		return h(Portal, null,
			h("div", {
				ref: badgeRef,
				style: badgeStyle,
				title: "点一下打开设置 · 按住拖动可以放到任意位置",
				role: "button",
				tabIndex: 0,
				onPointerDown: onPointerDown,
				onPointerMove: onPointerMove,
				onPointerUp: onPointerUp,
				onPointerCancel: onPointerUp,
				onKeyDown: onKeyDown,
			},
				h("span", { style: Object.assign({}, S.dot, { background: C.accent, boxShadow: "0 0 8px " + C.accent }) }),
				"电脑操控",
			),
			open ? h(Panel, { open: open, anchor: anchor, onClose: () => setOpen(false), onResetPos: resetPos }) : null,
		);
	}

	/* ------------------------------------------------------------------- apply */

	function apply(ctx) {
		ctx.slots.inject("shell.overlay", () => ctx.slots.register({
			name: "shell.overlay",
			id: "dsh-computeruse-panel",
			order: 60,
		}, () => h(react.Fragment, null,
			h(Safe, null, h(StatusStrip)),
			h(Safe, null, h(Launcher)),
		)));
	}

	exports.name = name;
	exports.inject = inject;
	exports.apply = apply;
	return module.exports;
}
});
