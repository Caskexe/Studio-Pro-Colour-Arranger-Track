// run-tests.js
// Usage: node run-tests.js "<source folder>" ["<built .package file>"]
// Needs only Node. No packages to install.

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");
const _de = assert.deepStrictEqual.bind(assert);
assert.deepStrictEqual = (a, b, m) => _de(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), m);
const { makeHost, loadScripts, makeContext } = require("./mockhost");

const SRC = path.resolve(process.argv[2] || "../source");
const PKG = process.argv[3] ? path.resolve(process.argv[3]) : null;

let passed = 0, failed = 0;
const failures = [];
function test(name, fn) {
	try { fn(); passed++; console.log("  ok   " + name); }
	catch (e) { failed++; failures.push(name); console.log("  FAIL " + name + "\n       " + (e.message || e).split("\n").join("\n       ")); }
}
function section(t) { console.log("\n" + t); }

// ---- load the pure logic on its own -----------------------------------
const coreCtx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(SRC, "colourcore.js"), "utf8"), coreCtx);
const AEC = coreCtx.AEC;

function cfg(rules, extra) {
	const c = AEC.newConfig();
	(rules || []).forEach(([p, t, h]) => { const m = AEC.makeRule(p, t, h); assert.ok(m.rule, m.error); c.rules.push(m.rule); });
	Object.assign(c, extra || {});
	return c;
}
const findColour = (matcher, name) => { const h = matcher.find(name); return h ? h.rule.colour : null; };

// =======================================================================
section("HEX validation and colour conversion");
test("accepts six digits with and without hash, any case", () => {
	assert.strictEqual(AEC.normaliseHex("#ff5733"), "#FF5733");
	assert.strictEqual(AEC.normaliseHex("ff5733"), "#FF5733");
	assert.strictEqual(AEC.normaliseHex("  #Ff5733  "), "#FF5733");
});
test("expands three digit shorthand", () => assert.strictEqual(AEC.normaliseHex("#f53"), "#FF5533"));
test("rejects bad values", () => {
	["", "#", "#12345", "#1234567", "#GGGGGG", "red", "#FF57331", "##FF5733", "#FF 5733", null, undefined, "#12345G"]
		.forEach((v) => assert.strictEqual(AEC.normaliseHex(v), null, "should reject " + JSON.stringify(v)));
});
test("host colour matches the API reference getColorVal helper (0xAABBGGRR)", () => {
	// helper copied from the docs for an independent check
	const ref = (hex) => { const v = parseInt(hex, 16); const r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255; return ((b << 16) | (g << 8) | r) | 0xff000000; };
	["FF5733", "000000", "FFFFFF", "2FE4C8", "0000FF", "123456"].forEach((h) => assert.strictEqual(AEC.hexToHost("#" + h), ref(h)));
	assert.strictEqual((AEC.hexToHost("#FF0000") >>> 0), 0xFF0000FF);   // red is the low byte
});
test("host colour round trips back to the same HEX", () => {
	for (let i = 0; i < 2000; i++) {
		const hex = "#" + ((Math.random() * 0xFFFFFF) | 0).toString(16).toUpperCase().padStart(6, "0");
		assert.strictEqual(AEC.hostToHex(AEC.hexToHost(hex)), hex);
	}
	assert.strictEqual(AEC.hostToHex(2434491), "#BB2525");   // a value seen in the API reference
});
test("sameHostColour ignores alpha", () => {
	assert.ok(AEC.sameHostColour(AEC.hexToHost("#BB2525"), 2434491));
	assert.ok(!AEC.sameHostColour(AEC.hexToHost("#BB2526"), 2434491));
});

// =======================================================================
section("Rule validation");
test("empty and whitespace patterns are rejected", () => {
	assert.ok(AEC.makeRule("", "Exact", "#FF0000").error);
	assert.ok(AEC.makeRule("   ", "Exact", "#FF0000").error);
	assert.ok(AEC.makeRule(null, "Exact", "#FF0000").error);
});
test("bad match type and colour are rejected with a message", () => {
	assert.ok(/match type/i.test(AEC.makeRule("x", "Regex", "#FF0000").error));
	assert.ok(/valid HEX/i.test(AEC.makeRule("x", "Exact", "nope").error));
});
test("match types are normalised", () => {
	["starts with", "StartsWith", "STARTS WITH", "starts_with"].forEach((t) => assert.strictEqual(AEC.makeRule("x", t, "#FFF").rule.matchType, "Starts With"));
});
test("patterns are trimmed and control characters flattened", () => {
	assert.strictEqual(AEC.makeRule("  Kick\t\n ", "Exact", "#FFF").rule.pattern, "Kick");
});
test("over long patterns are rejected", () => assert.ok(AEC.makeRule("x".repeat(300), "Exact", "#FFF").error));
test("duplicates are found, case aware", () => {
	const c = cfg([["Kick", "Exact", "#FF0000"]]);
	assert.strictEqual(AEC.findDuplicate(c, AEC.makeRule("KICK", "Exact", "#00F").rule, -1), 0);
	assert.strictEqual(AEC.findDuplicate(c, AEC.makeRule("KICK", "Contains", "#00F").rule, -1), -1);
	c.caseSensitive = true;
	assert.strictEqual(AEC.findDuplicate(c, AEC.makeRule("KICK", "Exact", "#00F").rule, -1), -1);
	assert.strictEqual(AEC.findDuplicate(c, AEC.makeRule("Kick", "Exact", "#00F").rule, 0), -1);
});

// =======================================================================
section("Matching");
test("Exact compares the whole name", () => {
	const m = AEC.buildMatcher(cfg([["Kick", "Exact", "#FF0000"]]));
	assert.strictEqual(findColour(m, "Kick"), "#FF0000");
	assert.strictEqual(findColour(m, "Kick 2"), null);
	assert.strictEqual(findColour(m, "Big Kick"), null);
	assert.strictEqual(findColour(m, ""), null);
});
test("Contains finds the pattern anywhere", () => {
	const m = AEC.buildMatcher(cfg([["Kick", "Contains", "#00FF00"]]));
	["Kick", "Kick 2", "Big Kick", "Big Kick Loud"].forEach((n) => assert.strictEqual(findColour(m, n), "#00FF00", n));
	assert.strictEqual(findColour(m, "Snare"), null);
});
test("Starts With compares only the beginning", () => {
	const m = AEC.buildMatcher(cfg([["Kick", "Starts With", "#0000FF"]]));
	assert.strictEqual(findColour(m, "Kick"), "#0000FF");
	assert.strictEqual(findColour(m, "Kick Loud"), "#0000FF");
	assert.strictEqual(findColour(m, "Big Kick"), null);
	assert.strictEqual(findColour(m, "Kic"), null);
});
test("case insensitive by default", () => {
	const m = AEC.buildMatcher(cfg([["kick", "Exact", "#FF0000"], ["SNARE", "Contains", "#00FF00"], ["Hat", "Starts With", "#0000FF"]]));
	assert.strictEqual(findColour(m, "KICK"), "#FF0000");
	assert.strictEqual(findColour(m, "the snare loop"), "#00FF00");
	assert.strictEqual(findColour(m, "HAT open"), "#0000FF");
});
test("case sensitive when switched on", () => {
	const m = AEC.buildMatcher(cfg([["Kick", "Exact", "#FF0000"]], { caseSensitive: true }));
	assert.strictEqual(findColour(m, "Kick"), "#FF0000");
	assert.strictEqual(findColour(m, "kick"), null);
});
test("special characters are plain text, not patterns", () => {
	const m = AEC.buildMatcher(cfg([["a.b*", "Contains", "#FF0000"], ["(x)", "Exact", "#00FF00"], ["[", "Starts With", "#0000FF"]]));
	assert.strictEqual(findColour(m, "xa.b*y"), "#FF0000");
	assert.strictEqual(findColour(m, "aXbb"), null);
	assert.strictEqual(findColour(m, "(x)"), "#00FF00");
	assert.strictEqual(findColour(m, "[intro]"), "#0000FF");
});
test("names like __proto__ and constructor are safe", () => {
	const m = AEC.buildMatcher(cfg([["x", "Contains", "#FF0000"]]));
	["__proto__", "constructor", "hasOwnProperty", "toString"].forEach((n) => assert.strictEqual(findColour(m, n), null));
});
test("non string names do not throw", () => {
	const m = AEC.buildMatcher(cfg([["1", "Contains", "#FF0000"]]));
	assert.strictEqual(findColour(m, 123), "#FF0000");
	assert.strictEqual(findColour(m, null), null);
	assert.strictEqual(findColour(m, undefined), null);
});
test("multiple rules with different colours", () => {
	const m = AEC.buildMatcher(cfg([["Kick", "Contains", "#FF0000"], ["Snare", "Contains", "#00FF00"], ["Bass", "Starts With", "#0000FF"]]));
	assert.strictEqual(findColour(m, "Kick 1"), "#FF0000");
	assert.strictEqual(findColour(m, "Snare 1"), "#00FF00");
	assert.strictEqual(findColour(m, "Bass Line"), "#0000FF");
	assert.strictEqual(findColour(m, "Vocal"), null);
});
test("invalid rules are ignored and counted", () => {
	const c = AEC.newConfig();
	c.rules.push({ pattern: "", matchType: "Exact", colour: "#FF0000" });
	c.rules.push({ pattern: "ok", matchType: "Bogus", colour: "#FF0000" });
	c.rules.push({ pattern: "ok", matchType: "Exact", colour: "zzz" });
	c.rules.push({ pattern: "good", matchType: "Exact", colour: "#00FF00" });
	const m = AEC.buildMatcher(c);
	assert.strictEqual(m.activeRules, 1);
	assert.strictEqual(m.ignoredRules, 3);
	assert.strictEqual(findColour(m, "good"), "#00FF00");
});
test("results are cached per name, not recomputed", () => {
	const m = AEC.buildMatcher(cfg([["a", "Contains", "#FF0000"]]));
	const a = m.find("alpha"), b = m.find("alpha");
	assert.strictEqual(a, b);
});

section("Priority of overlapping rules");
test("Exact beats Starts With beats Contains, whatever the list order", () => {
	const perms = [
		[["Kick", "Contains", "#111111"], ["Kick", "Starts With", "#222222"], ["Kick", "Exact", "#333333"]],
		[["Kick", "Exact", "#333333"], ["Kick", "Starts With", "#222222"], ["Kick", "Contains", "#111111"]],
		[["Kick", "Starts With", "#222222"], ["Kick", "Contains", "#111111"], ["Kick", "Exact", "#333333"]]
	];
	perms.forEach((rules) => {
		const m = AEC.buildMatcher(cfg(rules));
		assert.strictEqual(findColour(m, "Kick"), "#333333");
		assert.strictEqual(findColour(m, "Kick Loud"), "#222222");
		assert.strictEqual(findColour(m, "Big Kick"), "#111111");
	});
});
test("longer pattern wins within the same match type", () => {
	const m = AEC.buildMatcher(cfg([["Kick", "Contains", "#111111"], ["Kick Drum", "Contains", "#222222"]]));
	assert.strictEqual(findColour(m, "Kick Drum Loop"), "#222222");
	assert.strictEqual(findColour(m, "Kick Loop"), "#111111");
	const m2 = AEC.buildMatcher(cfg([["Kick Drum", "Contains", "#222222"], ["Kick", "Contains", "#111111"]]));
	assert.strictEqual(findColour(m2, "Kick Drum Loop"), "#222222");
});
test("list order breaks a complete tie", () => {
	const m = AEC.buildMatcher(cfg([["ab", "Contains", "#111111"], ["cd", "Contains", "#222222"]]));
	assert.strictEqual(findColour(m, "abcd"), "#111111");
	const m2 = AEC.buildMatcher(cfg([["cd", "Contains", "#222222"], ["ab", "Contains", "#111111"]]));
	assert.strictEqual(findColour(m2, "abcd"), "#222222");
});
test("equal rules differing only in case follow list order", () => {
	const c = cfg([["Kick", "Contains", "#111111"]]);
	c.rules.push({ pattern: "KICK", matchType: "Contains", colour: "#222222" });
	assert.strictEqual(findColour(AEC.buildMatcher(c), "kick"), "#111111");
});
test("match type outranks pattern length", () => {
	const m = AEC.buildMatcher(cfg([["Kick Drum Loud", "Contains", "#111111"], ["Kick", "Starts With", "#222222"]]));
	assert.strictEqual(findColour(m, "Kick Drum Loud"), "#222222");
});

section("Performance");
test("100,000 events against 200 rules stays fast", () => {
	const rules = [];
	for (let i = 0; i < 200; i++) rules.push(["token" + i, i % 3 ? "Contains" : "Starts With", "#" + (1000 + i).toString(16).padStart(6, "0")]);
	const m = AEC.buildMatcher(cfg(rules));
	const t0 = Date.now();
	let hits = 0;
	for (let i = 0; i < 100000; i++) if (m.find("Audio " + (i % 5000) + " token" + (i % 250) + " take")) hits++;
	const ms = Date.now() - t0;
	console.log("       " + ms + " ms, " + hits + " hits");
	assert.ok(ms < 3000, "too slow: " + ms + " ms");
});

// =======================================================================
section("TXT export and import");
const NASTY = [
	["Kick", "Exact", "#FF5733"], ["Pipe | inside | pattern", "Contains", "#00FF00"], ["Quote \" and ' and & and <tag>", "Starts With", "#0000FF"],
	["#hash first", "Contains", "#123ABC"], ["Ünï çödé ♪", "Contains", "#ABCDEF"], ["a=b", "Exact", "#010203"], ["  spaced  inner", "Contains", "#FEDCBA"]
];
test("round trip keeps every rule, colour and the order", () => {
	const c = cfg(NASTY, { caseSensitive: true, showSummary: false });
	const text = AEC.toTxtLines(c).join("\n");
	const back = AEC.parseTxt(text);
	assert.ok(back.ok, back.error);
	assert.deepStrictEqual(back.config.rules, c.rules);
	assert.strictEqual(back.config.caseSensitive, true);
	assert.strictEqual(back.config.showSummary, false);
	assert.strictEqual(back.skipped.length, 0);
});
test("empty configuration round trips", () => {
	const back = AEC.parseTxt(AEC.toTxtLines(AEC.newConfig()).join("\n"));
	assert.ok(back.ok); assert.strictEqual(back.config.rules.length, 0);
});
test("lines can be reordered by editing the order numbers", () => {
	const text = "ArrangementEventColours TXT version 1\n3|Exact|#000003|c\n1|Exact|#000001|a\n2|Exact|#000002|b";
	assert.deepStrictEqual(AEC.parseTxt(text).config.rules.map((r) => r.pattern), ["a", "b", "c"]);
});
test("Windows line endings and a BOM are accepted", () => {
	const text = "\uFEFFArrangementEventColours TXT version 1\r\n1|Exact|#FF0000|Kick\r\n";
	const r = AEC.parseTxt(text);
	assert.ok(r.ok, r.error); assert.strictEqual(r.config.rules[0].pattern, "Kick");
});
test("a missing header is refused with a clear message", () => {
	const r = AEC.parseTxt("1|Exact|#FF0000|Kick");
	assert.ok(!r.ok); assert.ok(/not an Arrangement Event Colours text file/.test(r.error), r.error);
});
test("bad lines are skipped and reported, good ones kept", () => {
	const text = ["ArrangementEventColours TXT version 1", "1|Exact|#FF0000|Kick", "2|Exact|nope|Snare", "3|Wrong|#00FF00|Hat", "4|Exact|#00FF00", "random words"].join("\n");
	const r = AEC.parseTxt(text);
	assert.ok(r.ok); assert.strictEqual(r.config.rules.length, 1); assert.strictEqual(r.skipped.length, 4);
	assert.ok(/Line 3/.test(r.skipped[0].where));
});
test("a file with only bad rules fails", () => {
	const r = AEC.parseTxt("ArrangementEventColours TXT version 1\n1|Exact|nope|x");
	assert.ok(!r.ok); assert.ok(/No valid rules/.test(r.error));
});
test("a newer format version is refused", () => {
	const r = AEC.parseTxt("ArrangementEventColours TXT version 9\n1|Exact|#FF0000|x");
	assert.ok(!r.ok); assert.ok(/newer version/.test(r.error));
});
test("unknown settings are ignored", () => {
	const r = AEC.parseTxt("ArrangementEventColours TXT version 1\nfutureThing=7\n1|Exact|#FF0000|x");
	assert.ok(r.ok); assert.strictEqual(r.config.rules.length, 1);
});

section("XML export and import");
test("round trip keeps every rule, colour and the order", () => {
	const c = cfg(NASTY, { caseSensitive: true, showSummary: false });
	const text = AEC.toXmlLines(c).join("\n");
	const back = AEC.parseXml(text);
	assert.ok(back.ok, back.error);
	assert.deepStrictEqual(back.config.rules, c.rules);
	assert.strictEqual(back.config.caseSensitive, true);
	assert.strictEqual(back.config.showSummary, false);
});
test("exported XML is well formed", () => {
	const { execFileSync } = require("child_process");
	const tmp = path.join(require("os").tmpdir(), "aec-test.xml");
	fs.writeFileSync(tmp, AEC.toXmlLines(cfg(NASTY)).join("\n"), "utf8");
	execFileSync("python3", ["-I", "-c", "import sys, xml.dom.minidom as m; d = m.parse(sys.argv[1]); print(len(d.getElementsByTagName('Rule')))", tmp]);
});
test("order attribute decides the order, not the file position", () => {
	const text = '<ArrangementEventColours version="1"><Rule order="2" matchType="Exact" colour="#000002" pattern="b"/><Rule order="1" matchType="Exact" colour="#000001" pattern="a"/></ArrangementEventColours>';
	assert.deepStrictEqual(AEC.parseXml(text).config.rules.map((r) => r.pattern), ["a", "b"]);
});
test("comments, declarations and BOM are fine; entities decode", () => {
	const text = '\uFEFF<?xml version="1.0"?>\n<!-- hi -->\n<ArrangementEventColours><Rule matchType="exact" colour="f00" pattern="A &amp; B &#x41; &#66;"/></ArrangementEventColours>';
	const r = AEC.parseXml(text);
	assert.ok(r.ok, r.error); assert.strictEqual(r.config.rules[0].pattern, "A & B A B"); assert.strictEqual(r.config.rules[0].colour, "#FF0000");
});
test("a closing angle bracket inside an attribute value is handled", () => {
	const r = AEC.parseXml('<ArrangementEventColours><Rule matchType="Contains" colour="#FFF" pattern="a>b"/></ArrangementEventColours>');
	assert.ok(r.ok, r.error); assert.strictEqual(r.config.rules[0].pattern, "a>b");
});
const BAD_XML = {
	"truncated": '<ArrangementEventColours><Rule matchType="Exact" colour="#FFF" pattern="a"/>',
	"mismatched closing tag": '<ArrangementEventColours><Rule matchType="Exact" colour="#FFF" pattern="a"></Rules></ArrangementEventColours>',
	"unclosed tag": '<ArrangementEventColours><Rule matchType="Exact" colour="#FFF" pattern="a"',
	"unquoted attribute": '<ArrangementEventColours><Rule matchType=Exact colour="#FFF" pattern="a"/></ArrangementEventColours>',
	"unknown entity": '<ArrangementEventColours><Rule matchType="Exact" colour="#FFF" pattern="a &nbsp; b"/></ArrangementEventColours>',
	"lone ampersand": '<ArrangementEventColours><Rule matchType="Exact" colour="#FFF" pattern="a & b"/></ArrangementEventColours>',
	"two roots": '<ArrangementEventColours/><ArrangementEventColours/>',
	"duplicate attribute": '<ArrangementEventColours><Rule matchType="Exact" matchType="Exact" colour="#FFF" pattern="a"/></ArrangementEventColours>',
	"unclosed comment": '<!-- oops <ArrangementEventColours/>',
	"no elements": '<?xml version="1.0"?>',
	"garbage tag": '<ArrangementEventColours><1bad/></ArrangementEventColours>'
};
Object.keys(BAD_XML).forEach((k) => test("malformed XML refused safely: " + k, () => {
	const r = AEC.parseXml(BAD_XML[k]);
	assert.ok(!r.ok, "should have failed"); assert.ok(r.error.length > 10);
}));
test("wrong root element is refused", () => {
	const r = AEC.parseXml('<Skin><Rule matchType="Exact" colour="#FFF" pattern="a"/></Skin>');
	assert.ok(!r.ok); assert.ok(/not an Arrangement Event Colours XML/.test(r.error));
});
test("newer format version is refused", () => {
	const r = AEC.parseXml('<ArrangementEventColours version="5"/>');
	assert.ok(!r.ok); assert.ok(/newer version/.test(r.error));
});
test("invalid rules inside valid XML are skipped and reported", () => {
	const r = AEC.parseXml('<ArrangementEventColours><Rule matchType="Exact" colour="#FFF" pattern="ok"/><Rule matchType="Exact" colour="nope" pattern="x"/><Rule matchType="Exact" colour="#FFF" pattern=""/></ArrangementEventColours>');
	assert.ok(r.ok); assert.strictEqual(r.config.rules.length, 1); assert.strictEqual(r.skipped.length, 2);
});
test("an empty XML configuration is valid", () => {
	const r = AEC.parseXml('<ArrangementEventColours version="1"/>');
	assert.ok(r.ok); assert.strictEqual(r.config.rules.length, 0);
});

section("Format detection and hostile input");
test("format comes from content, not extension", () => {
	assert.strictEqual(AEC.detectFormat('  \n<ArrangementEventColours/>'), "xml");
	assert.strictEqual(AEC.detectFormat("ArrangementEventColours TXT version 1"), "txt");
	assert.strictEqual(AEC.detectFormat("\uFEFF<x/>"), "xml");
});
test("TXT content in a .xml file and XML in a .txt file both import", () => {
	const c = cfg([["Kick", "Exact", "#FF0000"]]);
	assert.ok(AEC.parseAny(AEC.toTxtLines(c).join("\n")).ok);
	assert.ok(AEC.parseAny(AEC.toXmlLines(c).join("\n")).ok);
});
test("empty, whitespace, binary and unrelated files fail cleanly", () => {
	["", "   \n\n", null, undefined, "\u0000\u0001\u0002binary\uFFFD", "Hello, this is a letter.\nIt has lines.", "{\"json\": true}", "<html><body>hi</body></html>"]
		.forEach((t) => { const r = AEC.parseAny(t); assert.ok(!r.ok, JSON.stringify(t)); assert.ok(typeof r.error === "string" && r.error.length > 5); });
});
test("rule count limit applies on import", () => {
	const lines = ["ArrangementEventColours TXT version 1"];
	for (let i = 0; i < AEC.MAX_RULES + 1; i++) lines.push((i + 1) + "|Exact|#FF0000|p" + i);
	const r = AEC.parseTxt(lines.join("\n"));
	assert.ok(!r.ok); assert.ok(/limit/.test(r.error));
});
test("a 2000 rule file imports quickly", () => {
	const c = AEC.newConfig();
	for (let i = 0; i < 2000; i++) c.rules.push({ pattern: "p" + i, matchType: "Contains", colour: "#FF0000" });
	const t0 = Date.now();
	assert.ok(AEC.parseXml(AEC.toXmlLines(c).join("\n")).ok);
	assert.ok(AEC.parseTxt(AEC.toTxtLines(c).join("\n")).ok);
	assert.ok(Date.now() - t0 < 2000);
});

section("Merging");
test("merge adds new rules at the end, keeps existing positions and settings", () => {
	const cur = cfg([["a", "Exact", "#111111"], ["b", "Exact", "#222222"]], { caseSensitive: false });
	const imp = cfg([["c", "Exact", "#333333"], ["a", "Exact", "#111111"], ["d", "Exact", "#444444"]], { caseSensitive: true });
	const m = AEC.mergeConfigs(cur, imp, false);
	assert.deepStrictEqual(m.config.rules.map((r) => r.pattern), ["a", "b", "c", "d"]);
	assert.strictEqual(m.added, 2); assert.strictEqual(m.unchanged, 1); assert.strictEqual(m.config.caseSensitive, false);
});
test("merge never overwrites a different colour unless asked", () => {
	const cur = cfg([["a", "Exact", "#111111"]]);
	const imp = cfg([["A", "Exact", "#999999"]]);
	assert.strictEqual(AEC.countConflicts(cur, imp), 1);
	const keep = AEC.mergeConfigs(cur, imp, false);
	assert.strictEqual(keep.config.rules[0].colour, "#111111"); assert.strictEqual(keep.kept, 1);
	const over = AEC.mergeConfigs(cur, imp, true);
	assert.strictEqual(over.config.rules[0].colour, "#999999"); assert.strictEqual(over.updated, 1);
	assert.strictEqual(cur.rules[0].colour, "#111111", "the original config must not be mutated");
});
test("merge refuses to exceed the rule limit", () => {
	const cur = AEC.newConfig(), imp = AEC.newConfig();
	for (let i = 0; i < 1500; i++) cur.rules.push({ pattern: "c" + i, matchType: "Exact", colour: "#FF0000" });
	for (let i = 0; i < 1500; i++) imp.rules.push({ pattern: "i" + i, matchType: "Exact", colour: "#FF0000" });
	assert.ok(!AEC.mergeConfigs(cur, imp, false).ok);
});

// =======================================================================
// Integration tests against the mock host
// =======================================================================
function fresh() {
	const host = makeHost();
	const ctx = loadScripts(SRC, host);
	return { host, ctx };
}
function seedRules(h, rules, extra) {
	const c = cfg(rules, extra);
	h.files.set("local://$USERCONTENT/Scripts/Colour Arranger Track/rules.xml", AEC.toXmlLines(c).join("\n") + "\n");
}
const STORE = "local://$USERCONTENT/Scripts/Colour Arranger Track/rules.xml";
const evt = (name, color, extra) => Object.assign({ name, color: color === undefined ? 0 : color, start: 12.5, length: 4, mediaType: "Audio", isMuted: 0 }, extra || {});
const deepCopy = (o) => JSON.parse(JSON.stringify(o));

section("Package files");
test("classfactory, metainfo and skin agree with the code", () => {
	const cf = fs.readFileSync(path.join(SRC, "classfactory.xml"), "utf8");
	const meta = fs.readFileSync(path.join(SRC, "metainfo.xml"), "utf8");
	const { ctx } = fresh();
	const classes = [...cf.matchAll(/<ScriptClass[\s\S]*?>/g)].map((m) => m[0]);
	assert.strictEqual(classes.length, 2);
	const ids = new Set();
	classes.forEach((c) => {
		const attr = (n) => (new RegExp(n + '="([^"]*)"').exec(c) || [])[1];
		assert.ok(/^\{[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}\}$/.test(attr("classID")), "GUID format");
		ids.add(attr("classID"));
		assert.strictEqual(attr("category"), "EditTask");
		assert.ok(fs.existsSync(path.join(SRC, attr("sourceFile"))));
		assert.strictEqual(typeof ctx[attr("functionName")], "function", attr("functionName"));
		const obj = ctx[attr("functionName")]();
		assert.ok(typeof obj.prepareEdit === "function" && typeof obj.performEdit === "function");
	});
	assert.strictEqual(ids.size, 2, "class IDs must be unique");
	assert.ok(cf.indexOf('name="Colour Arranger Track"') > 0);
	assert.ok(new RegExp('Package:ID" value="' + ctx.kPackageID.replace(/\./g, "\\.") + '"').test(meta));
	assert.ok(/Package:SkinFile" value="skin\/"/.test(meta));
	assert.ok(fs.existsSync(path.join(SRC, "skin", "skin.xml")));
});
test("every skin control is backed by a parameter or the list model", () => {
	const skin = fs.readFileSync(path.join(SRC, "skin", "skin.xml"), "utf8");
	const { host, ctx } = fresh();
	const form = /<Form name="([^"]+)"/.exec(skin)[1];
	assert.strictEqual(form, ctx.kSettingsForm);
	const task = ctx.createSettingsTask();
	let checked = [];
	host.state.dialogScript = (c) => {
		const names = new Set([...skin.matchAll(/<(?:EditBox|Button|CheckBox|SelectBox|ColorBox|ListView)\b[^>]*?\bname="([^"]+)"/g)].map((m) => m[1]));
		names.forEach((n) => { assert.ok(c.findParameter(n) || c[n], "skin control '" + n + "' has nothing behind it"); checked.push(n); });
		assert.ok(c.RuleList, "ListView needs the RuleList property");
	};
	task.prepareEdit({});
	assert.ok(checked.length >= 18, "checked " + checked.length);
	assert.strictEqual(host.log.dialogs[0].form, form);
	assert.strictEqual(host.log.dialogs[0].theme.packageID, ctx.kPackageID);
});
test("no equals signs in code comments and tabs used for indentation", () => {
	["colourcore.js", "colourmain.js"].forEach((f) => {
		const lines = fs.readFileSync(path.join(SRC, f), "utf8").split("\n");
		lines.forEach((l, i) => {
			if (/^\s*\/\//.test(l)) assert.ok(l.indexOf("=") < 0, f + ":" + (i + 1) + " comment contains an equals sign");
			assert.ok(!/^ +\S/.test(l), f + ":" + (i + 1) + " indented with spaces");
		});
	});
});
test("every API used is one the reference documents", () => {
	const allowed = new Set([
		"Host.Url", "Host.IO", "Host.IO.createTextFile", "Host.IO.openTextFile", "Host.IO.File", "Host.GUI.alert", "Host.GUI.openUrl", "Host.GUI.ask", "Host.GUI.runDialog",
		"Host.GUI.Themes.getTheme", "Host.GUI.Constants.kYes", "Host.Console.writeLine", "Host.Classes.createInstance", "Host.Signals.advise",
		"Host.Signals.unadvise", "Host.Engine.TrackColorPalette", "Host.Results.kResultOk", "Host.Results.kResultFalse", "Host.Results.kResultFailed",
		"Host.Interfaces.IEditTask", "Host.Interfaces.IController", "Host.Interfaces.IParamObserver", "Host.Interfaces.IObserver"]);
	const code = fs.readFileSync(path.join(SRC, "colourmain.js"), "utf8") + fs.readFileSync(path.join(SRC, "colourcore.js"), "utf8");
	const used = new Set([...code.matchAll(/\bHost(?:\.[A-Za-z]+)+/g)].map((m) => m[0]));
	used.forEach((u) => assert.ok(allowed.has(u), "undocumented host call: " + u));
});

section("Command: Colour Arranger Track");
function runColour(rules, tracks, extra, ctxOpts) {
	const { host, ctx } = fresh();
	if (rules) seedRules(host, rules, extra);
	const fake = makeContext(tracks, ctxOpts);
	const task = ctx.createColourEventsTask();
	assert.strictEqual(task.prepareEdit(fake.context), 0);
	const result = task.performEdit(fake.context);
	return { host, fake, result, tracks };
}
test("colours matching events with the right host colour, nothing else", () => {
	const tracks = [
		{ name: "Arranger", arranger: true, events: [evt("Kick 1"), evt("Snare"), evt("Vocal Lead"), evt("Bass Line", 5), evt("kick loop"), evt("HAT"), evt("")] },
		{ name: "Audio track decoy", events: [evt("Kick decoy"), evt("Snare"), evt("Bass decoy")] }
	];
	const before = deepCopy(tracks);
	const r = runColour([["Kick", "Contains", "#FF0000"], ["Snare", "Exact", "#00FF00"], ["Bass", "Starts With", "#0000FF"]], tracks);
	const colourOf = (n) => r.fake.calls.filter((c) => c[0] === n).map((c) => c[1]);
	assert.deepStrictEqual(colourOf("Kick 1"), [AEC.hexToHost("#FF0000")]);
	assert.deepStrictEqual(colourOf("kick loop"), [AEC.hexToHost("#FF0000")]);
	assert.deepStrictEqual(colourOf("Snare"), [AEC.hexToHost("#00FF00")]);
	assert.deepStrictEqual(colourOf("Bass Line"), [AEC.hexToHost("#0000FF")]);
	assert.strictEqual(r.fake.calls.length, 4);
	assert.ok(r.fake.calls.every((c) => c[0].indexOf("decoy") < 0 && !(c[0] === "Snare" && tracks[1].events[1].color)), "events on other tracks must never be touched");
	assert.strictEqual(tracks[1].events[0].color, 0);
	// every property other than color is untouched
	const strip = (ts) => ts.map((t) => t.events.map((e) => { const c = Object.assign({}, e); delete c.color; return c; }));
	assert.deepStrictEqual(strip(tracks), strip(before));
	assert.strictEqual(tracks[0].events[2].color, 0, "an unmatched event keeps its colour");
	assert.strictEqual(r.result, 0);
});
test("runs as a single undo step and reports a summary", () => {
	const r = runColour([["Kick", "Contains", "#FF0000"]], [{ events: [evt("Kick"), evt("Snare")] }]);
	assert.deepStrictEqual(r.fake.journal, [["begin", "Colour Arranger Track"], ["end", false]]);
	assert.strictEqual(r.host.log.alerts.length, 1);
	assert.ok(/Sections checked: 2/.test(r.host.log.alerts[0]) && /Recoloured: 1/.test(r.host.log.alerts[0]) && /No matching rule: 1/.test(r.host.log.alerts[0]), r.host.log.alerts[0]);
});
test("a second run skips events that already have the colour", () => {
	const tracks = [{ events: [evt("Kick"), evt("Kick 2")] }];
	const { host, ctx } = fresh();
	seedRules(host, [["Kick", "Contains", "#FF0000"]]);
	const fake = makeContext(tracks);
	const task = ctx.createColourEventsTask();
	task.performEdit(fake.context);
	assert.strictEqual(fake.calls.length, 2);
	task.performEdit(fake.context);
	assert.strictEqual(fake.calls.length, 2, "no extra writes");
	assert.ok(/Already the right colour: 2/.test(host.log.alerts[1]));
	assert.deepStrictEqual(fake.journal[3], ["end", true], "an empty run is rolled back, leaving no undo step");
});
test("an event with no custom colour is coloured even for black", () => {
	const tracks = [{ events: [evt("x", 0)] }];
	const r = runColour([["x", "Exact", "#000000"]], tracks);
	assert.strictEqual(r.fake.calls.length, 1);
});
test("no rules configured gives guidance and changes nothing", () => {
	const r = runColour(null, [{ events: [evt("Kick")] }]);
	assert.strictEqual(r.fake.calls.length, 0);
	assert.ok(/no colour rules/.test(r.host.log.alerts[0]));
	assert.strictEqual(r.fake.journal.length, 0);
});
test("no events matching any rule gives a clear message and changes nothing", () => {
	const r = runColour([["Zzz", "Exact", "#FF0000"]], [{ events: [evt("Kick"), evt("Snare")] }]);
	assert.strictEqual(r.fake.calls.length, 0);
	assert.ok(/No Arranger Track sections matched any of the 1 colour rule/.test(r.host.log.alerts[0]), r.host.log.alerts[0]);
	assert.deepStrictEqual(r.fake.journal[1], ["end", true]);
});
test("an empty arrangement is handled", () => {
	const r = runColour([["Kick", "Exact", "#FF0000"]], []);
	assert.ok(/no sections/i.test(r.host.log.alerts[0]));
	const r2 = runColour([["Kick", "Exact", "#FF0000"]], [{ events: [] }, { events: [] }]);
	assert.ok(/no sections/i.test(r2.host.log.alerts[0]));
});
test("summary can be switched off, but problems are still reported", () => {
	const quiet = runColour([["Kick", "Exact", "#FF0000"]], [{ events: [evt("Kick")] }], { showSummary: false });
	assert.strictEqual(quiet.host.log.alerts.length, 0);
	assert.strictEqual(quiet.fake.calls.length, 1);
	const none = runColour([["Zzz", "Exact", "#FF0000"]], [{ events: [evt("Kick")] }], { showSummary: false });
	assert.strictEqual(none.host.log.alerts.length, 1);
});
test("locked events that refuse the change are counted, the rest still done", () => {
	const r = runColour([["K", "Contains", "#FF0000"]], [{ events: [evt("K1"), evt("K2"), evt("K3")] }], {}, { lockedNames: ["K2"] });
	assert.strictEqual(r.fake.calls.length, 2);
	assert.ok(/Could not be recoloured: 1/.test(r.host.log.alerts[0]), r.host.log.alerts[0]);
});
test("a crash part way rolls everything back", () => {
	const { host, ctx } = fresh();
	seedRules(host, [["K", "Contains", "#FF0000"]]);
	const fake = makeContext([{ events: [evt("K1")] }]);
	fake.context.editor.model.arranger.getArrangerTrack = () => ({ createIterator: () => ({ next: () => { throw new Error("boom"); } }) });
	const res = ctx.createColourEventsTask().performEdit(fake.context);
	assert.strictEqual(res, host.Host.Results.kResultFailed);
	assert.deepStrictEqual(fake.journal[1], ["end", true]);
	assert.ok(/undone/.test(host.log.alerts[0]));
});
test("events on every other track are ignored, even when the Arranger Track is not first", () => {
	const tracks = [{ name: "Audio", events: [evt("Kick A")] }, { name: "Arranger", arranger: true, events: [evt("Kick B")] }, { name: "Instrument", events: [evt("Kick C")] }];
	const r = runColour([["Kick", "Contains", "#FF0000"]], tracks);
	assert.deepStrictEqual(r.fake.calls.map((c) => c[0]), ["Kick B"]);
});
test("if the Arranger Track cannot be reached nothing at all is coloured", () => {
	const tracks = [{ events: [evt("Kick")] }];
	[{ noArranger: true }, { noIterator: true }].forEach((o) => {
		const r = runColour([["Kick", "Exact", "#FF0000"]], tracks, {}, o);
		assert.strictEqual(r.fake.calls.length, 0);
		assert.strictEqual(r.fake.journal.length, 0);
		assert.ok(/nothing was changed/.test(r.host.log.alerts[0]), r.host.log.alerts[0]);
		assert.strictEqual(r.result, r.host.Host.Results.kResultFailed);
	});
});
test("case sensitive setting is honoured by the command", () => {
	const r = runColour([["Kick", "Exact", "#FF0000"]], [{ events: [evt("kick"), evt("Kick")] }], { caseSensitive: true });
	assert.strictEqual(r.fake.calls.length, 1); assert.strictEqual(r.fake.calls[0][0], "Kick");
});
test("a large arrangement of 50,000 events completes quickly", () => {
	const events = [];
	for (let i = 0; i < 50000; i++) events.push(evt("Clip " + (i % 400) + (i % 7 === 0 ? " Kick" : "")));
	const t0 = Date.now();
	const r = runColour([["Kick", "Contains", "#FF0000"], ["Clip 1", "Starts With", "#00FF00"]], [{ events }], { showSummary: false });
	const ms = Date.now() - t0;
	console.log("       " + ms + " ms, " + r.fake.calls.length + " recoloured");
	assert.ok(ms < 5000);
	assert.ok(r.fake.calls.length > 5000);
});
test("a corrupt rules file is kept as a backup and the user is told", () => {
	const { host, ctx } = fresh();
	host.files.set(STORE, "<ArrangementEventColours><Rule");
	const fake = makeContext([{ events: [evt("Kick")] }]);
	ctx.createColourEventsTask().performEdit(fake.context);
	assert.ok(host.log.alerts[0].indexOf("could not be read") >= 0, host.log.alerts[0]);
	assert.ok(host.files.has("local://$USERCONTENT/Scripts/Colour Arranger Track/rules (unreadable).xml"));
	assert.strictEqual(fake.calls.length, 0);
});

// ---- settings dialog driver ----------------------------------------------
function withDialog(setup, script) {
	const { host, ctx } = fresh();
	if (setup) setup(host);
	const task = ctx.createSettingsTask();
	let controller = null;
	const press = (name) => { const p = controller.findParameter(name); p.value = 1; controller.paramChanged(p); };
	const setText = (name, text) => { const p = controller.findParameter(name); p.string = text; controller.paramChanged(p); };
	const pickColour = (hex) => { const p = controller.findParameter("RuleColor"); p.value = AEC.hexToHost(hex); controller.paramChanged(p); };
	const setType = (i) => { controller.findParameter("MatchType").value = i; };
	const select = (i) => { controller.RuleList.selectedIndexes = [i]; controller.notify(controller.RuleList, {}); };
	const rows = () => controller.RuleList._items.map((it) => it.details);
	const saved = () => { const t = host.files.get(STORE); return t ? AEC.parseXml(t).config : null; };
	host.state.dialogScript = (c) => { controller = c; script({ c, host, press, setText, pickColour, setType, select, rows, saved }); };
	const res = task.prepareEdit({});
	return { host, res, task };
}

section("Settings dialog");
test("opens, shows an empty list, and returns without performing an edit", () => {
	const out = withDialog(null, (d) => { assert.strictEqual(d.rows().length, 0); assert.strictEqual(d.c.findParameter("MatchType")._items.join(), "Exact,Contains,Starts With"); });
	assert.strictEqual(out.res, 1);
	assert.strictEqual(out.host.log.dialogs.length, 1);
});
test("list columns show pattern, match type and colour", () => {
	withDialog((h) => seedRules(h, [["Kick", "Exact", "#FF5733"]]), (d) => {
		assert.deepStrictEqual(d.c.RuleList.columns.list.map((c) => c[2]), ["order", "pattern", "match", "colour"]);
		assert.deepStrictEqual(d.rows()[0], { index: 0, order: "1", pattern: "Kick", match: "Exact", colour: "#FF5733" });
	});
});
test("add a rule: saved to disk, listed, colour from the HEX field", () => {
	withDialog(null, (d) => {
		d.setText("PatternText", "Kick"); d.setType(0); d.setText("HexText", "ff5733"); d.press("AddBtn");
		assert.strictEqual(d.rows().length, 1);
		assert.deepStrictEqual(d.saved().rules, [{ pattern: "Kick", matchType: "Exact", colour: "#FF5733" }]);
	});
});
test("add uses each of the three match types", () => {
	withDialog(null, (d) => {
		["Exact", "Contains", "Starts With"].forEach((t, i) => { d.setText("PatternText", "p" + i); d.setType(i); d.press("AddBtn"); });
		assert.deepStrictEqual(d.saved().rules.map((r) => r.matchType), ["Exact", "Contains", "Starts With"]);
	});
});
test("empty pattern and duplicates are refused with a message", () => {
	const out = withDialog(null, (d) => {
		d.setText("PatternText", "   "); d.press("AddBtn");
		assert.strictEqual(d.rows().length, 0);
		d.setText("PatternText", "Kick"); d.press("AddBtn"); d.press("AddBtn");
		assert.strictEqual(d.rows().length, 1);
	});
	assert.ok(/empty/.test(out.host.log.alerts[0]));
	assert.ok(/already uses this pattern/.test(out.host.log.alerts[1]));
});
test("edit: selecting a rule loads it, update saves the change", () => {
	withDialog((h) => seedRules(h, [["Kick", "Exact", "#FF0000"], ["Snare", "Contains", "#00FF00"]]), (d) => {
		d.select(1);
		assert.strictEqual(d.c.PatternText.string, "Snare");
		assert.strictEqual(d.c.MatchType.value, 1);
		assert.strictEqual(d.c.HexText.string, "#00FF00");
		d.setText("PatternText", "Snare Drum"); d.setType(2); d.pickColour("#123456"); d.press("UpdateBtn");
		assert.deepStrictEqual(d.saved().rules[1], { pattern: "Snare Drum", matchType: "Starts With", colour: "#123456" });
		assert.deepStrictEqual(d.saved().rules[0], { pattern: "Kick", matchType: "Exact", colour: "#FF0000" });
		assert.strictEqual(d.rows().length, 2);
	});
});
test("update without a selection explains what to do", () => {
	const out = withDialog(null, (d) => { d.setText("PatternText", "x"); d.press("UpdateBtn"); });
	assert.ok(/Select a rule/.test(out.host.log.alerts[0]));
});
test("delete asks first, and respects No", () => {
	withDialog((h) => { seedRules(h, [["Kick", "Exact", "#FF0000"], ["Snare", "Exact", "#00FF00"]]); h.state.askAnswers = [false, true]; }, (d) => {
		d.select(0); d.press("DeleteBtn");
		assert.strictEqual(d.rows().length, 2, "No keeps the rule");
		d.press("DeleteBtn");
		assert.deepStrictEqual(d.saved().rules.map((r) => r.pattern), ["Snare"]);
		assert.strictEqual(d.rows().length, 1);
	});
});
test("move up and down reorder and save, and stop at the ends", () => {
	withDialog((h) => seedRules(h, [["a", "Exact", "#111111"], ["b", "Exact", "#222222"], ["c", "Exact", "#333333"]]), (d) => {
		d.select(2); d.press("MoveUpBtn");
		assert.deepStrictEqual(d.saved().rules.map((r) => r.pattern), ["a", "c", "b"]);
		d.press("MoveUpBtn"); d.press("MoveUpBtn");
		assert.deepStrictEqual(d.saved().rules.map((r) => r.pattern), ["c", "a", "b"]);
		d.press("MoveDownBtn");
		assert.deepStrictEqual(d.saved().rules.map((r) => r.pattern), ["a", "c", "b"]);
	});
});
test("colour picker updates HEX, HEX updates the picker, both stay in step", () => {
	withDialog(null, (d) => {
		d.pickColour("#2FE4C8");
		assert.strictEqual(d.c.HexText.string, "#2FE4C8");
		d.setText("HexText", "#abc");
		assert.strictEqual(d.c.HexText.string, "#AABBCC");
		assert.strictEqual(AEC.hostToHex(d.c.RuleColor.value), "#AABBCC");
		d.setText("HexText", "00ff7f");
		assert.strictEqual(d.c.HexText.string, "#00FF7F");
		assert.strictEqual(AEC.hostToHex(d.c.RuleColor.value), "#00FF7F");
	});
});
test("an invalid HEX value is rejected, explained and reverted", () => {
	const out = withDialog(null, (d) => {
		d.setText("HexText", "#112233");
		d.setText("HexText", "banana");
		assert.strictEqual(d.c.HexText.string, "#112233");
		assert.strictEqual(AEC.hostToHex(d.c.RuleColor.value), "#112233");
		d.setText("PatternText", "x"); d.press("AddBtn");
		assert.strictEqual(d.saved().rules[0].colour, "#112233");
	});
	assert.ok(/not a valid HEX/.test(out.host.log.alerts[0]));
});
test("colour of an existing rule can be changed at any time", () => {
	withDialog((h) => seedRules(h, [["Kick", "Exact", "#FF0000"]]), (d) => {
		d.select(0); d.pickColour("#0000FF"); d.press("UpdateBtn");
		assert.strictEqual(d.saved().rules[0].colour, "#0000FF");
		d.setText("HexText", "#00FF00"); d.press("UpdateBtn");
		assert.strictEqual(d.saved().rules[0].colour, "#00FF00");
	});
});
test("case sensitive and summary checkboxes persist", () => {
	withDialog(null, (d) => {
		const cs = d.c.findParameter("CaseSensitive"); cs.value = 1; d.c.paramChanged(cs);
		const ss = d.c.findParameter("ShowSummary"); ss.value = 0; d.c.paramChanged(ss);
		assert.strictEqual(d.saved().caseSensitive, true);
		assert.strictEqual(d.saved().showSummary, false);
	});
	withDialog((h) => seedRules(h, [], { caseSensitive: true, showSummary: false }), (d) => {
		assert.strictEqual(d.c.findParameter("CaseSensitive").value, 1);
		assert.strictEqual(d.c.findParameter("ShowSummary").value, 0);
	});
});
test("rules survive closing and reopening the dialog", () => {
	const h = makeHost();
	const ctx = loadScripts(SRC, h);
	h.state.dialogScript = (c) => { c.PatternText.string = "Persist"; const b = c.findParameter("AddBtn"); b.value = 1; c.paramChanged(b); };
	ctx.createSettingsTask().prepareEdit({});
	h.state.dialogScript = (c) => assert.deepStrictEqual(c.RuleList._items.map((i) => i.details.pattern), ["Persist"]);
	ctx.createSettingsTask().prepareEdit({});
});
test("saved rules drive the colour command in a fresh session", () => {
	const h = makeHost();
	const ctx = loadScripts(SRC, h);
	h.state.dialogScript = (c) => { c.PatternText.string = "Kick"; c.HexText.string = "#FF5733"; c.paramChanged(c.findParameter("HexText")); const b = c.findParameter("AddBtn"); b.value = 1; c.paramChanged(b); };
	ctx.createSettingsTask().prepareEdit({});
	const ctx2 = loadScripts(SRC, h);
	const fake = makeContext([{ events: [evt("Kick 1")] }]);
	ctx2.createColourEventsTask().performEdit(fake.context);
	assert.strictEqual(fake.calls[0][1], AEC.hexToHost("#FF5733"));
});

test("website and GitHub buttons open the right addresses", () => {
	const out = withDialog(null, (d) => { d.press("WebsiteBtn"); d.press("GithubBtn"); });
	assert.deepStrictEqual(out.host.log.opened, ["https://cask.zone", "https://github.com/Caskexe/Studio-Pro-Colour-Arranger-Track"]);
	assert.strictEqual(out.host.log.alerts.length, 0);
});
test("if a link cannot be opened the address is shown instead", () => {
	const out = withDialog((h) => { h.state.failOpen = true; }, (d) => d.press("WebsiteBtn"));
	assert.ok(/https:\/\/cask\.zone/.test(out.host.log.alerts[0]));
});

section("Export and import through the dialog");
const SAMPLE = [["Kick", "Exact", "#FF5733"], ["Pipe | here", "Contains", "#00FF00"], ["Snare & <Hat>", "Starts With", "#0000FF"]];
["txt", "xml"].forEach((fmt) => {
	const out = "C:/exports/rules." + fmt;
	test(fmt.toUpperCase() + " export writes a file that imports back identically (replace)", () => {
		withDialog((h) => seedRules(h, SAMPLE, { caseSensitive: true }), (d) => {
			d.host.state.nextPath = out;
			d.press(fmt === "txt" ? "ExportTxtBtn" : "ExportXmlBtn");
			assert.ok(d.host.files.has(out));
			assert.ok(/Exported 3 rule/.test(d.host.log.alerts[0]));
			// wipe the rules, then bring the file back
			d.host.state.askAnswers = [true, true]; // delete + replace
			["a", "b", "c"].forEach(() => { d.select(0); d.press("DeleteBtn"); });
			assert.strictEqual(d.saved().rules.length, 0);
			d.press("ImportReplaceBtn");
			assert.deepStrictEqual(d.saved().rules, AEC.parseAny(d.host.files.get(out)).config.rules);
			assert.deepStrictEqual(d.saved().rules, cfg(SAMPLE).rules);
			assert.strictEqual(d.saved().caseSensitive, true);
			assert.strictEqual(d.rows().length, 3);
		});
	});
});
test("export adds a missing extension and uses the right file filter", () => {
	withDialog((h) => seedRules(h, SAMPLE), (d) => {
		d.host.state.nextPath = "C:/exports/myrules";
		d.press("ExportXmlBtn");
		assert.ok(d.host.files.has("C:/exports/myrules.xml"));
		assert.deepStrictEqual(d.host.log.filters.map((f) => f.extension), ["xml"]);
	});
});
test("cancelling the file dialog does nothing", () => {
	withDialog((h) => seedRules(h, SAMPLE), (d) => {
		d.host.state.selectorResult = 0;
		d.press("ExportTxtBtn"); d.press("ImportMergeBtn"); d.press("ImportReplaceBtn");
		assert.strictEqual(d.host.log.alerts.length, 0);
		assert.strictEqual(d.rows().length, 3);
	});
});
test("import offers both file types", () => {
	withDialog(null, (d) => { d.host.state.selectorResult = 0; d.press("ImportMergeBtn"); assert.deepStrictEqual(d.host.log.filters.map((f) => f.extension), ["txt", "xml"]); });
});
test("replace asks first, and No keeps the current rules", () => {
	withDialog((h) => { seedRules(h, [["keep", "Exact", "#111111"]]); h.files.set("C:/in.txt", AEC.toTxtLines(cfg(SAMPLE)).join("\n")); h.state.askAnswers = [false]; }, (d) => {
		d.host.state.nextPath = "C:/in.txt";
		d.press("ImportReplaceBtn");
		assert.ok(/Replace your 1 current rule/.test(d.host.log.asks[0]));
		assert.deepStrictEqual(d.saved().rules.map((r) => r.pattern), ["keep"]);
	});
});
test("merge adds new rules and never silently overwrites a different colour", () => {
	withDialog((h) => {
		seedRules(h, [["Kick", "Exact", "#111111"]]);
		h.files.set("C:/in.xml", AEC.toXmlLines(cfg([["Kick", "Exact", "#999999"], ["New", "Contains", "#222222"]])).join("\n"));
		h.state.askAnswers = [false];
	}, (d) => {
		d.host.state.nextPath = "C:/in.xml";
		d.press("ImportMergeBtn");
		assert.ok(/1 imported rule\(s\) already exist/.test(d.host.log.asks[0]));
		assert.deepStrictEqual(d.saved().rules, [{ pattern: "Kick", matchType: "Exact", colour: "#111111" }, { pattern: "New", matchType: "Contains", colour: "#222222" }]);
		assert.ok(/1 added, 0 recoloured, 0 identical, 1 kept/.test(d.host.log.alerts[0]), d.host.log.alerts[0]);
	});
	withDialog((h) => {
		seedRules(h, [["Kick", "Exact", "#111111"]]);
		h.files.set("C:/in.xml", AEC.toXmlLines(cfg([["Kick", "Exact", "#999999"]])).join("\n"));
		h.state.askAnswers = [true];
	}, (d) => { d.host.state.nextPath = "C:/in.xml"; d.press("ImportMergeBtn"); assert.strictEqual(d.saved().rules[0].colour, "#999999"); });
});
test("merge with no conflicts does not ask anything", () => {
	withDialog((h) => { seedRules(h, [["a", "Exact", "#111111"]]); h.files.set("C:/in.txt", AEC.toTxtLines(cfg([["b", "Exact", "#222222"]])).join("\n")); }, (d) => {
		d.host.state.nextPath = "C:/in.txt"; d.press("ImportMergeBtn");
		assert.strictEqual(d.host.log.asks.length, 0);
		assert.deepStrictEqual(d.saved().rules.map((r) => r.pattern), ["a", "b"]);
	});
});
test("imported rule order is preserved", () => {
	const ordered = cfg([["z", "Exact", "#000001"], ["y", "Exact", "#000002"], ["x", "Exact", "#000003"]]);
	["txt", "xml"].forEach((fmt) => withDialog((h) => h.files.set("C:/in." + fmt, (fmt === "txt" ? AEC.toTxtLines(ordered) : AEC.toXmlLines(ordered)).join("\n")), (d) => {
		d.host.state.nextPath = "C:/in." + fmt; d.press("ImportReplaceBtn");
		assert.deepStrictEqual(d.rows().map((r) => r.pattern), ["z", "y", "x"]);
	}));
});
test("a wrongly named file is still recognised by its content", () => {
	withDialog((h) => h.files.set("C:/in.txt", AEC.toXmlLines(cfg(SAMPLE)).join("\n")), (d) => {
		d.host.state.nextPath = "C:/in.txt"; d.press("ImportReplaceBtn");
		assert.strictEqual(d.rows().length, 3);
		assert.ok(/XML/.test(d.host.log.asks[0]));
	});
});
test("unsupported, malformed or missing files fail safely and change nothing", () => {
	const cases = { "C:/empty.txt": "", "C:/junk.txt": "hello world\nthis is not a config", "C:/trunc.xml": '<ArrangementEventColours><Rule matchType="Exact"', "C:/wrong.xml": "<html/>" };
	withDialog((h) => { seedRules(h, SAMPLE); Object.keys(cases).forEach((k) => h.files.set(k, cases[k])); }, (d) => {
		Object.keys(cases).concat(["C:/missing.txt"]).forEach((p) => {
			d.host.state.nextPath = p;
			d.press("ImportReplaceBtn"); d.press("ImportMergeBtn");
		});
		assert.strictEqual(d.host.log.asks.length, 0, "never asks to replace for a bad file");
		assert.ok(d.host.log.alerts.every((a) => /Import failed/.test(a)), d.host.log.alerts.join("\n---\n"));
		assert.strictEqual(d.host.log.alerts.length, 10);
		assert.deepStrictEqual(d.saved().rules, cfg(SAMPLE).rules);
		assert.strictEqual(d.rows().length, 3);
	});
});
test("a partly invalid file imports its good rules and says what was skipped", () => {
	withDialog((h) => h.files.set("C:/in.txt", "ArrangementEventColours TXT version 1\n1|Exact|#FF0000|ok\n2|Exact|nope|nope"), (d) => {
		d.host.state.nextPath = "C:/in.txt"; d.press("ImportReplaceBtn");
		assert.ok(/1 invalid entry/.test(d.host.log.asks[0]), d.host.log.asks[0]);
		assert.strictEqual(d.rows().length, 1);
	});
});
test("write failures are reported, not hidden", () => {
	withDialog((h) => seedRules(h, SAMPLE), (d) => {
		d.host.state.failWrites = true; d.host.state.nextPath = "C:/denied/out.txt";
		d.press("ExportTxtBtn");
		assert.ok(/could not be written/.test(d.host.log.alerts[0]));
	});
});

// ---- package archive ------------------------------------------------------
if (PKG) {
	section("Built .package file");
	const { execFileSync } = require("child_process");
	const listing = () => execFileSync("python3", ["-I", "-c", "import sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print('\\n'.join(i.filename for i in z.infolist()))", PKG]).toString().trim().split("\n");
	test("is a valid zip with the required files at the archive root", () => {
		const names = listing();
		["metainfo.xml", "classfactory.xml", "colourmain.js", "colourcore.js", "skin/skin.xml"].forEach((n) => assert.ok(names.indexOf(n) >= 0, "missing " + n + " in " + names.join()));
		names.forEach((n) => { assert.ok(n.indexOf("\\") < 0, "backslash in " + n); assert.ok(!/^\.|\/\./.test(n), "hidden file " + n); });
	});
	test("archive contents are identical to the source folder", () => {
		const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "aec-pkg-"));
		execFileSync("python3", ["-I", "-c", "import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])", PKG, tmp]);
		listing().forEach((n) => assert.strictEqual(fs.readFileSync(path.join(tmp, n), "utf8"), fs.readFileSync(path.join(SRC, n), "utf8"), n));
		// and the extracted package loads and runs
		const host = makeHost();
		const ctx = loadScripts(tmp, host);
		assert.strictEqual(typeof ctx.createColourEventsTask, "function");
	});
}

console.log("\n" + passed + " passed, " + failed + " failed");
if (failed) { console.log("Failed:\n - " + failures.join("\n - ")); process.exit(1); }
