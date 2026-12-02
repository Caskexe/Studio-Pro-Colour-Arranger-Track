// mockhost.js
// A small in-memory stand-in for the Studio Pro host, covering only the API
// calls the script uses. Every call here mirrors a documented host method.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

function makeHost(opts) {
	opts = opts || {};
	const files = new Map();      // url string to text
	const log = { alerts: [], asks: [], console: [], dialogs: [], filters: [], selectorFolders: [] };
	const state = {
		askAnswers: [],           // queued answers, true means Yes
		nextPath: null,           // path the file selector returns
		selectorResult: 1,
		dialogScript: null,       // function(controller) run while the dialog is open
		failWrites: false
	};

	function UrlObj(s) { this.native = arguments[1]; this.url = String(s).replace(/\/+$/, ""); }
	UrlObj.prototype.descend = function (n) { this.url += "/" + n; };
	UrlObj.prototype.ascend = function () { this.url = this.url.substring(0, this.url.lastIndexOf("/")); };
	Object.defineProperty(UrlObj.prototype, "name", { get() { return this.url.substring(this.url.lastIndexOf("/") + 1); } });
	Object.defineProperty(UrlObj.prototype, "extension", { get() { const n = this.name; return n.indexOf(".") < 0 ? "" : n.substring(n.lastIndexOf(".") + 1); } });

	function makeParam(name, kind) {
		const p = { name, kind, value: 0, string: "", _items: [] };
		p.appendString = function (s) { this._items.push(s); };
		p.removeAll = function () { this._items = []; };
		return p;
	}

	function ParamList() {
		const params = {};
		this.controller = null;
		const add = (kind) => (...args) => {
			const name = args[args.length - 1];
			const p = makeParam(name, kind);
			params[name] = p;
			return p;
		};
		this.addString = add("string");
		this.addList = add("list");
		this.addColor = add("color");
		this.addInteger = add("integer");
		this.addParam = add("param");
		this.findParameter = (n) => params[n] || null;
		this._params = params;
	}

	function ListViewModel() {
		const items = [];
		this._items = items;
		this.selectedIndexes = [];
		this.columns = { list: [], addColumn(...a) { this.list.push(a); } };
		Object.defineProperty(this, "itemCount", { get() { return items.length; } });
		this.newItem = (id) => ({ id, details: {} });
		this.addItem = (it) => { items.push(it); };
		this.removeItem = (it) => { const i = items.indexOf(it); if (i >= 0) items.splice(i, 1); };
		this.getItem = (i) => items[i];
		this.changed = () => {};
		this.itemView = { setFocusItem(i) { } };
		this.getSelectedItems = () => {
			const sel = this.selectedIndexes.map((i) => items[i]).filter(Boolean);
			let pos = 0;
			return { count: sel.length, newIterator: () => ({ done: () => pos >= sel.length, next: () => sel[pos++] }) };
		};
	}

	function FileSelector() {
		const filters = [];
		this.fileName = "";
		this.addFilter = (f) => { filters.push(f); log.filters.push(f); };
		this.setFileName = (n) => { this.fileName = n; };
		this.setFolder = (f) => { log.selectorFolders.push(f.url || String(f)); };
		this.runOpen = (t) => { this.title = t; return state.selectorResult; };
		this.runSave = (t) => { this.title = t; return state.selectorResult; };
		this.getPath = () => state.nextPath ? new UrlObj(state.nextPath) : null;
	}

	const Host = {
		Url: function (s) { return new UrlObj(s); },
		Interfaces: new Proxy({}, { get: (t, k) => String(k) }),
		Results: { kResultOk: 0, kResultFalse: 1, kResultFailed: -2147467259 },
		Console: { writeLine: (t) => log.console.push(String(t)) },
		Engine: { TrackColorPalette: { count: 256 } },
		Signals: { advise() {}, unadvise() {} },
		Classes: {
			createInstance(n) {
				if (n === "CCL:ParamList") return new ParamList();
				if (n === "Host:ListViewModel") return new ListViewModel();
				if (n === "CCL:FileSelector") return new FileSelector();
				throw new Error("unknown class " + n);
			}
		},
		GUI: {
			Constants: { kYes: 0, kNo: 1 },
			Themes: { getTheme: (id) => ({ packageID: id }) },
			openUrl: (u) => { if (state.failOpen) throw new Error("x"); log.opened = (log.opened || []); log.opened.push(u.url); },
			alert: (m) => { log.alerts.push(String(m)); },
			ask: (m) => { log.asks.push(String(m)); const a = state.askAnswers.length ? state.askAnswers.shift() : true; return a ? 0 : 1; },
			runDialog: (theme, form, controller) => { log.dialogs.push({ theme, form }); if (state.dialogScript) state.dialogScript(controller); return 1; }
		},
		IO: {
			createTextFile(url) {
				if (state.failWrites) return null;
				const lines = [];
				return { writeLine: (l) => lines.push(String(l)), close: () => files.set(url.url, lines.join("\n") + "\n") };
			},
			openTextFile(url) {
				if (!files.has(url.url)) return null;
				const lines = files.get(url.url).replace(/\n$/, "").split("\n");
				let i = 0;
				return { get endOfStream() { return i >= lines.length; }, readLine: () => lines[i++], close() {} };
			},
			File(url) {
				return {
					exists: () => (files.has(url.url) ? 1 : 0),
					copyTo: (dest) => { files.set(dest.url, files.get(url.url)); },
					remove: () => { files.delete(url.url); }
				};
			}
		}
	};

	return { Host, files, log, state, UrlObj };
}

// Loads the real script files into one sandbox, like Studio Pro does.
function loadScripts(sourceDir, host) {
	const sandbox = { Host: host.Host, console };
	const ctx = vm.createContext(sandbox);
	sandbox.include_file = (name) => {
		const code = fs.readFileSync(path.join(sourceDir, name), "utf8");
		vm.runInContext(code, ctx, { filename: name });
	};
	vm.runInContext(fs.readFileSync(path.join(sourceDir, "colourmain.js"), "utf8"), ctx, { filename: "colourmain.js" });
	return ctx;
}

// Builds a fake arrangement. Tracks are { name, events: [ { name, color, ... } ] }.
function makeContext(tracks, opts) {
	opts = opts || {};
	const calls = [];
	const journal = [];
	function iter(list) { let i = 0; return { next: () => (i < list.length ? list[i++] : null) }; }
	// The first track flagged arranger (or else the first track) is the Arranger Track.
	const arrTrack = tracks.find((t) => t.arranger) || tracks[0] || { events: [] };
	const arrHandle = opts.noIterator ? { name: "Arranger Track" } : { name: "Arranger Track", createIterator: () => iter(arrTrack.events) };
	const editor = { model: { arranger: { getArrangerTrack: () => (opts.noArranger ? null : arrHandle) } } };
	const functions = {
		root: { createIterator: () => iter(tracks.map((t) => ({ createIterator: () => iter(t.events), hidden: !!t.hidden }))) },
		beginMultiple: (n) => journal.push(["begin", n]),
		endMultiple: (c) => journal.push(["end", c]),
		colorizeEvent: (ev, colour) => {
			if (opts.lockedNames && opts.lockedNames.indexOf(ev.name) >= 0) throw new Error("locked");
			calls.push([ev.name, colour]);
			ev.color = colour & 0xFFFFFF;   // the host reports colours without alpha
		}
	};
	return { context: { functions, editor }, calls, journal };
}

module.exports = { makeHost, loadScripts, makeContext };
