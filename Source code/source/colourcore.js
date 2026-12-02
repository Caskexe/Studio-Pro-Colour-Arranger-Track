// colourcore.js
// Pure logic for the Arrangement Event Colours script: HEX handling, rule
// validation, matching and priority, plus TXT and XML import and export.
// Nothing in this file touches the Studio Pro host, so it can be tested alone.
//
// Rule priority (documented for users in the README as well):
//   1. Match type: Exact beats Starts With, which beats Contains.
//   2. Within the same match type, the longer pattern wins.
//   3. If both are still equal, the rule higher up the list wins.

var AEC = (function ()
{
	var FORMAT_VERSION = 1;
	var MAX_RULES = 2000;
	var MAX_PATTERN_LENGTH = 256;
	var MATCH_TYPES = ["Exact", "Contains", "Starts With"];
	var TYPE_RANK = { "Exact": 3, "Starts With": 2, "Contains": 1 };
	var ROOT_TAG = "ArrangementEventColours";
	var TXT_MAGIC = "ArrangementEventColours TXT version ";

	// ------------------------------------------------------------------
	// Small helpers
	// ------------------------------------------------------------------

	function trim(text)
	{
		return String(text).replace(/^\s+|\s+$/g, "");
	}

	// Event names are single line, so control characters become spaces.
	function cleanPattern(text)
	{
		if (text === null || text === undefined)
			return "";
		return trim(String(text).replace(/[\u0000-\u001F\u007F]+/g, " "));
	}

	function toFlag(value, fallback)
	{
		if (value === null || value === undefined)
			return fallback;
		var s = trim(String(value)).toLowerCase();
		if (s === "1" || s === "true" || s === "yes" || s === "on")
			return true;
		if (s === "0" || s === "false" || s === "no" || s === "off")
			return false;
		return fallback;
	}

	// ------------------------------------------------------------------
	// Colours
	// ------------------------------------------------------------------

	// Accepts RRGGBB or RGB with or without a leading hash.
	// Returns the canonical upper case form #RRGGBB, or null when invalid.
	function normaliseHex(text)
	{
		if (text === null || text === undefined)
			return null;
		var s = trim(String(text));
		var m = /^#?([0-9A-Fa-f]{6})$/.exec(s);
		if (m)
			return "#" + m[1].toUpperCase();
		m = /^#?([0-9A-Fa-f])([0-9A-Fa-f])([0-9A-Fa-f])$/.exec(s);
		if (m)
			return ("#" + m[1] + m[1] + m[2] + m[2] + m[3] + m[3]).toUpperCase();
		return null;
	}

	// Studio Pro stores colours as 0xAABBGGRR. This is the helper from the
	// API reference (getColorVal), kept identical on purpose.
	function hexToHost(hex)
	{
		var value = parseInt(hex.substring(1), 16);
		var r = (value >> 16) & 0xFF;
		var g = (value >> 8) & 0xFF;
		var b = value & 0xFF;
		return ((b << 16) | (g << 8) | r) | 0xFF000000;
	}

	// The reverse of hexToHost. The alpha byte is ignored.
	function hostToHex(value)
	{
		var v = Number(value);
		var r = v & 0xFF;
		var g = (v >> 8) & 0xFF;
		var b = (v >> 16) & 0xFF;
		return "#" + pad2(r) + pad2(g) + pad2(b);
	}

	function pad2(n)
	{
		var s = n.toString(16).toUpperCase();
		return s.length < 2 ? "0" + s : s;
	}

	// True when two host colour values are the same visible colour.
	function sameHostColour(a, b)
	{
		return ((Number(a) & 0xFFFFFF) === (Number(b) & 0xFFFFFF));
	}

	// ------------------------------------------------------------------
	// Rules and configuration
	// ------------------------------------------------------------------

	function normaliseMatchType(text)
	{
		if (text === null || text === undefined)
			return null;
		var s = String(text).toLowerCase().replace(/[^a-z]/g, "");
		if (s === "exact")
			return "Exact";
		if (s === "contains")
			return "Contains";
		if (s === "startswith")
			return "Starts With";
		return null;
	}

	function newConfig()
	{
		return { caseSensitive: false, showSummary: true, rules: [] };
	}

	function cloneConfig(config)
	{
		var copy = newConfig();
		copy.caseSensitive = !!config.caseSensitive;
		copy.showSummary = !!config.showSummary;
		for (var i = 0; i < config.rules.length; i++)
		{
			var r = config.rules[i];
			copy.rules.push({ pattern: r.pattern, matchType: r.matchType, colour: r.colour });
		}
		return copy;
	}

	// Builds one validated rule. Returns { rule: ... } or { error: "..." }.
	function makeRule(pattern, matchType, colour)
	{
		var p = cleanPattern(pattern);
		if (p.length === 0)
			return { error: "The match pattern is empty." };
		if (p.length > MAX_PATTERN_LENGTH)
			return { error: "The match pattern is longer than " + MAX_PATTERN_LENGTH + " characters." };
		var t = normaliseMatchType(matchType);
		if (!t)
			return { error: "The match type must be Exact, Contains or Starts With." };
		var c = normaliseHex(colour);
		if (!c)
			return { error: "\"" + String(colour) + "\" is not a valid HEX colour. Use six digits such as #FF5733." };
		return { rule: { pattern: p, matchType: t, colour: c } };
	}

	function ruleKey(rule, caseSensitive)
	{
		var p = caseSensitive ? rule.pattern : rule.pattern.toLowerCase();
		return rule.matchType + "\u0001" + p;
	}

	// Index of an existing rule with the same pattern and match type, or -1.
	function findDuplicate(config, rule, ignoreIndex)
	{
		var key = ruleKey(rule, config.caseSensitive);
		for (var i = 0; i < config.rules.length; i++)
		{
			if (i === ignoreIndex)
				continue;
			if (ruleKey(config.rules[i], config.caseSensitive) === key)
				return i;
		}
		return -1;
	}

	// ------------------------------------------------------------------
	// Matching
	// ------------------------------------------------------------------

	// Prepares the rules once, so each event costs a handful of string
	// comparisons. Names are cached, so repeated names are only evaluated once.
	// Rules with an empty pattern, bad match type or bad colour are ignored.
	function buildMatcher(config)
	{
		var cs = !!config.caseSensitive;
		var prepared = [];
		var ignored = 0;

		for (var i = 0; i < config.rules.length; i++)
		{
			var r = config.rules[i];
			var check = makeRule(r ? r.pattern : "", r ? r.matchType : "", r ? r.colour : "");
			if (!check.rule)
			{
				ignored++;
				continue;
			}
			var p = check.rule.pattern;
			prepared.push({
				rule: check.rule,
				index: i,
				rank: TYPE_RANK[check.rule.matchType],
				text: cs ? p : p.toLowerCase(),
				hostColour: hexToHost(check.rule.colour)
			});
		}

		// Most specific first. The index makes the order fully deterministic.
		prepared.sort(function (a, b)
		{
			if (a.rank !== b.rank)
				return b.rank - a.rank;
			if (a.text.length !== b.text.length)
				return b.text.length - a.text.length;
			return a.index - b.index;
		});

		var cache = {};

		function test(entry, subject)
		{
			var type = entry.rule.matchType;
			if (type === "Exact")
				return subject === entry.text;
			if (type === "Starts With")
				return subject.length >= entry.text.length && subject.substring(0, entry.text.length) === entry.text;
			return subject.indexOf(entry.text) !== -1;
		}

		return {
			activeRules: prepared.length,
			ignoredRules: ignored,

			// Returns { rule, hostColour, index } for the winning rule, or null.
			find: function (name)
			{
				var text = (name === null || name === undefined) ? "" : String(name);
				var key = "n:" + text;
				if (cache.hasOwnProperty(key))
					return cache[key];
				var subject = cs ? text : text.toLowerCase();
				var found = null;
				for (var i = 0; i < prepared.length; i++)
				{
					if (test(prepared[i], subject))
					{
						found = prepared[i];
						break;
					}
				}
				cache[key] = found;
				return found;
			}
		};
	}

	// ------------------------------------------------------------------
	// Export
	// ------------------------------------------------------------------

	function toTxtLines(config)
	{
		var lines = [];
		lines.push(TXT_MAGIC + FORMAT_VERSION);
		lines.push("# Arrangement Event Colours for Studio Pro.");
		lines.push("# Rule lines are: order|match type|colour|pattern");
		lines.push("# Match type is Exact, Contains or Starts With. The pattern is everything after the third pipe.");
		lines.push("# Order 1 is the top of the list and wins ties between equally specific rules.");
		lines.push("caseSensitive=" + (config.caseSensitive ? "1" : "0"));
		lines.push("showSummary=" + (config.showSummary ? "1" : "0"));
		for (var i = 0; i < config.rules.length; i++)
		{
			var r = config.rules[i];
			lines.push((i + 1) + "|" + r.matchType + "|" + r.colour + "|" + r.pattern);
		}
		return lines;
	}

	function xmlEscape(text)
	{
		return String(text)
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;")
			.replace(/'/g, "&apos;");
	}

	function toXmlLines(config)
	{
		var lines = [];
		lines.push("<?xml version=\"1.0\" encoding=\"UTF-8\"?>");
		lines.push("<" + ROOT_TAG + " version=\"" + FORMAT_VERSION + "\" caseSensitive=\"" +
			(config.caseSensitive ? "1" : "0") + "\" showSummary=\"" + (config.showSummary ? "1" : "0") + "\">");
		for (var i = 0; i < config.rules.length; i++)
		{
			var r = config.rules[i];
			lines.push("\t<Rule order=\"" + (i + 1) + "\" matchType=\"" + xmlEscape(r.matchType) +
				"\" colour=\"" + xmlEscape(r.colour) + "\" pattern=\"" + xmlEscape(r.pattern) + "\"/>");
		}
		lines.push("</" + ROOT_TAG + ">");
		return lines;
	}

	// ------------------------------------------------------------------
	// Import: TXT
	// ------------------------------------------------------------------

	function stripBom(text)
	{
		return text.charCodeAt(0) === 0xFEFF ? text.substring(1) : text;
	}

	// Collects rule candidates, sorts them by their order field and builds
	// the final config. Shared by the TXT and XML readers.
	function finishImport(format, config, candidates, skipped)
	{
		candidates.sort(function (a, b)
		{
			if (a.order !== b.order)
				return a.order - b.order;
			return a.seq - b.seq;
		});
		for (var i = 0; i < candidates.length; i++)
			config.rules.push(candidates[i].rule);

		if (config.rules.length > MAX_RULES)
			return { ok: false, error: "The file holds " + config.rules.length + " rules. The limit is " + MAX_RULES + "." };

		if (config.rules.length === 0 && skipped.length > 0)
			return { ok: false, error: "No valid rules were found. " + describeSkip(skipped[0]) };

		return { ok: true, format: format, config: config, skipped: skipped };
	}

	function describeSkip(item)
	{
		return item.where + ": " + item.reason;
	}

	function parseTxt(text)
	{
		var lines = stripBom(text).split(/\r\n|\r|\n/);
		var config = newConfig();
		var candidates = [];
		var skipped = [];
		var sawMagic = false;

		for (var i = 0; i < lines.length; i++)
		{
			var raw = lines[i];
			var line = trim(raw);
			var where = "Line " + (i + 1);
			if (line.length === 0 || line.charAt(0) === "#" || line.charAt(0) === ";")
				continue;

			if (!sawMagic)
			{
				var mm = /^ArrangementEventColours\s+TXT\s+version\s+(\d+)$/i.exec(line);
				if (!mm)
					return { ok: false, error: "This is not an Arrangement Event Colours text file. The first line should read \"" + TXT_MAGIC + FORMAT_VERSION + "\"." };
				if (parseInt(mm[1], 10) > FORMAT_VERSION)
					return { ok: false, error: "This file was written by a newer version of the script (format " + mm[1] + "). Update the script to import it." };
				sawMagic = true;
				continue;
			}

			// Rule line. Only the first three pipes separate fields, so a
			// pattern may contain pipes itself.
			if (/^\d+\s*\|/.test(line))
			{
				var parts = splitRuleLine(raw);
				if (!parts)
				{
					skipped.push({ where: where, reason: "a rule needs four fields: order|match type|colour|pattern." });
					continue;
				}
				var made = makeRule(parts[3], parts[1], parts[2]);
				if (!made.rule)
				{
					skipped.push({ where: where, reason: made.error });
					continue;
				}
				candidates.push({ order: parseInt(parts[0], 10), seq: i, rule: made.rule });
				continue;
			}

			// Setting line, for example the case sensitive flag.
			var sm = /^([A-Za-z]+)\s*=\s*(.*)$/.exec(line);
			if (sm)
			{
				var key = sm[1].toLowerCase();
				if (key === "casesensitive")
					config.caseSensitive = toFlag(sm[2], false);
				else if (key === "showsummary")
					config.showSummary = toFlag(sm[2], true);
				// Unknown settings are ignored so newer files still load.
				continue;
			}

			skipped.push({ where: where, reason: "this line was not understood." });
		}

		if (!sawMagic)
			return { ok: false, error: "The file is empty or is not an Arrangement Event Colours text file." };

		return finishImport("txt", config, candidates, skipped);
	}

	function splitRuleLine(raw)
	{
		var s = trim(raw);
		var parts = [];
		var start = 0;
		for (var n = 0; n < 3; n++)
		{
			var at = s.indexOf("|", start);
			if (at === -1)
				return null;
			parts.push(trim(s.substring(start, at)));
			start = at + 1;
		}
		parts.push(s.substring(start));
		return parts;
	}

	// ------------------------------------------------------------------
	// Import: XML
	// ------------------------------------------------------------------

	function decodeEntities(text)
	{
		var bad = null;
		var entity = /&(#x[0-9A-Fa-f]+|#[0-9]+|[A-Za-z]+);/g;
		var out = text.replace(entity, function (whole, body)
		{
			if (body === "amp") return "&";
			if (body === "lt") return "<";
			if (body === "gt") return ">";
			if (body === "quot") return "\"";
			if (body === "apos") return "'";
			if (body.charAt(0) === "#")
			{
				var code = body.charAt(1) === "x" ? parseInt(body.substring(2), 16) : parseInt(body.substring(1), 10);
				if (code > 0 && code < 0x10000)
					return String.fromCharCode(code);
			}
			if (bad === null)
				bad = whole;
			return "";
		});
		// Any ampersand left in the original that is not part of an entity.
		if (bad === null && text.replace(entity, "").indexOf("&") !== -1)
			bad = "&";
		if (bad !== null)
			return { error: "an unsupported or broken entity (" + bad + ")" };
		return { value: out };
	}

	function lineAt(text, pos)
	{
		var n = 1;
		for (var i = 0; i < pos && i < text.length; i++)
			if (text.charAt(i) === "\n")
				n++;
		return n;
	}

	// Walks the tags in the text, checks they are balanced and collects each
	// element with its attributes and nesting depth. This is a deliberately
	// small reader for the one XML shape this script writes.
	function readXmlElements(text)
	{
		var elements = [];
		var stack = [];
		var rootCount = 0;
		var pos = 0;

		while (pos < text.length)
		{
			var lt = text.indexOf("<", pos);
			if (lt === -1)
				break;

			if (text.substr(lt, 4) === "<!--")
			{
				var endC = text.indexOf("-->", lt + 4);
				if (endC === -1)
					return { error: "Line " + lineAt(text, lt) + ": a comment is never closed." };
				pos = endC + 3;
				continue;
			}
			if (text.substr(lt, 9) === "<![CDATA[")
			{
				var endD = text.indexOf("]]>", lt + 9);
				if (endD === -1)
					return { error: "Line " + lineAt(text, lt) + ": a CDATA section is never closed." };
				pos = endD + 3;
				continue;
			}
			if (text.substr(lt, 2) === "<?")
			{
				var endP = text.indexOf("?>", lt + 2);
				if (endP === -1)
					return { error: "Line " + lineAt(text, lt) + ": a processing instruction is never closed." };
				pos = endP + 2;
				continue;
			}
			if (text.substr(lt, 2) === "<!")
			{
				var endB = text.indexOf(">", lt + 2);
				if (endB === -1)
					return { error: "Line " + lineAt(text, lt) + ": a declaration is never closed." };
				pos = endB + 1;
				continue;
			}

			// Find the end of the tag, ignoring any ">" inside quoted values.
			var i = lt + 1;
			var quote = "";
			var end = -1;
			while (i < text.length)
			{
				var ch = text.charAt(i);
				if (quote)
				{
					if (ch === quote)
						quote = "";
				}
				else if (ch === "\"" || ch === "'")
					quote = ch;
				else if (ch === ">")
				{
					end = i;
					break;
				}
				else if (ch === "<")
					break;
				i++;
			}
			if (end === -1)
				return { error: "Line " + lineAt(text, lt) + ": a tag is never closed with \">\"." };

			var inner = text.substring(lt + 1, end);
			pos = end + 1;

			if (inner.charAt(0) === "/")
			{
				var closeName = trim(inner.substring(1));
				var top = stack.length ? stack[stack.length - 1] : null;
				if (!top || top !== closeName)
					return { error: "Line " + lineAt(text, lt) + ": the closing tag </" + closeName + "> does not match " + (top ? "<" + top + ">" : "any open tag") + "." };
				stack.pop();
				continue;
			}

			var selfClose = false;
			if (inner.charAt(inner.length - 1) === "/")
			{
				selfClose = true;
				inner = inner.substring(0, inner.length - 1);
			}
			var nm = /^([A-Za-z_][\w.\-:]*)/.exec(inner);
			if (!nm)
				return { error: "Line " + lineAt(text, lt) + ": a tag has no valid name." };

			var tagName = nm[1];
			var rest = inner.substring(tagName.length);
			var attrs = {};
			var attrRe = /\s+([A-Za-z_][\w.\-:]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
			var consumed = 0;
			var am;
			while ((am = attrRe.exec(rest)) !== null)
			{
				if (am.index !== consumed)
					break;
				var rawVal = am[2] !== undefined ? am[2] : am[3];
				var dec = decodeEntities(rawVal);
				if (dec.error)
					return { error: "Line " + lineAt(text, lt) + ": the attribute " + am[1] + " has " + dec.error + "." };
				if (attrs.hasOwnProperty(am[1]))
					return { error: "Line " + lineAt(text, lt) + ": the attribute " + am[1] + " appears twice on <" + tagName + ">." };
				attrs[am[1]] = dec.value;
				consumed = attrRe.lastIndex;
			}
			if (trim(rest.substring(consumed)).length > 0)
				return { error: "Line " + lineAt(text, lt) + ": the tag <" + tagName + "> has attributes that could not be read." };

			if (stack.length === 0)
			{
				rootCount++;
				if (rootCount > 1)
					return { error: "Line " + lineAt(text, lt) + ": the file has more than one top level element." };
			}

			elements.push({ name: tagName, attrs: attrs, depth: stack.length, seq: elements.length });
			if (!selfClose)
				stack.push(tagName);
		}

		if (stack.length > 0)
			return { error: "The element <" + stack[stack.length - 1] + "> is never closed." };
		if (rootCount === 0)
			return { error: "The file contains no XML elements." };
		return { elements: elements };
	}

	function parseXml(text)
	{
		var read = readXmlElements(stripBom(text));
		if (read.error)
			return { ok: false, error: "The XML is malformed. " + read.error };

		var root = read.elements[0];
		if (root.name !== ROOT_TAG)
			return { ok: false, error: "This is not an Arrangement Event Colours XML file. Its top level element is <" + root.name + ">, not <" + ROOT_TAG + ">." };

		if (root.attrs.version !== undefined)
		{
			var v = parseInt(root.attrs.version, 10);
			if (isNaN(v))
				return { ok: false, error: "The version attribute \"" + root.attrs.version + "\" is not a number." };
			if (v > FORMAT_VERSION)
				return { ok: false, error: "This file was written by a newer version of the script (format " + v + "). Update the script to import it." };
		}

		var config = newConfig();
		config.caseSensitive = toFlag(root.attrs.caseSensitive, false);
		config.showSummary = toFlag(root.attrs.showSummary, true);

		var candidates = [];
		var skipped = [];
		var n = 0;
		for (var i = 1; i < read.elements.length; i++)
		{
			var el = read.elements[i];
			if (el.name !== "Rule" || el.depth !== 1)
				continue;
			n++;
			var where = "Rule " + n;
			var made = makeRule(el.attrs.pattern, el.attrs.matchType, el.attrs.colour);
			if (!made.rule)
			{
				skipped.push({ where: where, reason: made.error });
				continue;
			}
			var order = parseInt(el.attrs.order, 10);
			candidates.push({ order: isNaN(order) ? n : order, seq: n, rule: made.rule });
		}

		return finishImport("xml", config, candidates, skipped);
	}

	// ------------------------------------------------------------------
	// Import: format detection and merging
	// ------------------------------------------------------------------

	// The content decides, not the file extension.
	function detectFormat(text)
	{
		var s = stripBom(text).replace(/^\s+/, "");
		return s.charAt(0) === "<" ? "xml" : "txt";
	}

	function parseAny(text)
	{
		if (text === null || text === undefined || trim(stripBom(String(text))).length === 0)
			return { ok: false, error: "The file is empty." };
		var t = String(text);
		return detectFormat(t) === "xml" ? parseXml(t) : parseTxt(t);
	}

	// Counts imported rules that already exist with a different colour.
	function countConflicts(current, imported)
	{
		var map = {};
		var i;
		for (i = 0; i < current.rules.length; i++)
			map[ruleKey(current.rules[i], current.caseSensitive)] = current.rules[i];
		var n = 0;
		for (i = 0; i < imported.rules.length; i++)
		{
			var hit = map[ruleKey(imported.rules[i], current.caseSensitive)];
			if (hit && hit.colour !== imported.rules[i].colour)
				n++;
		}
		return n;
	}

	// Merges imported rules into a copy of the current config. New rules are
	// added at the end in their imported order. Existing rules keep their
	// position. Colour conflicts are only overwritten when asked to be.
	// The current settings are kept.
	function mergeConfigs(current, imported, overwriteConflicts)
	{
		var result = cloneConfig(current);
		var index = {};
		var i;
		for (i = 0; i < result.rules.length; i++)
			index[ruleKey(result.rules[i], result.caseSensitive)] = i;

		var added = 0, updated = 0, unchanged = 0, kept = 0;
		for (i = 0; i < imported.rules.length; i++)
		{
			var r = imported.rules[i];
			var key = ruleKey(r, result.caseSensitive);
			if (index.hasOwnProperty(key))
			{
				var existing = result.rules[index[key]];
				if (existing.colour === r.colour)
					unchanged++;
				else if (overwriteConflicts)
				{
					existing.colour = r.colour;
					updated++;
				}
				else
					kept++;
			}
			else
			{
				result.rules.push({ pattern: r.pattern, matchType: r.matchType, colour: r.colour });
				index[key] = result.rules.length - 1;
				added++;
			}
		}

		if (result.rules.length > MAX_RULES)
			return { ok: false, error: "Merging would give " + result.rules.length + " rules. The limit is " + MAX_RULES + "." };

		return { ok: true, config: result, added: added, updated: updated, unchanged: unchanged, kept: kept };
	}

	return {
		FORMAT_VERSION: FORMAT_VERSION,
		MAX_RULES: MAX_RULES,
		MATCH_TYPES: MATCH_TYPES,
		normaliseHex: normaliseHex,
		hexToHost: hexToHost,
		hostToHex: hostToHex,
		sameHostColour: sameHostColour,
		normaliseMatchType: normaliseMatchType,
		cleanPattern: cleanPattern,
		newConfig: newConfig,
		cloneConfig: cloneConfig,
		makeRule: makeRule,
		findDuplicate: findDuplicate,
		buildMatcher: buildMatcher,
		toTxtLines: toTxtLines,
		toXmlLines: toXmlLines,
		parseTxt: parseTxt,
		parseXml: parseXml,
		parseAny: parseAny,
		detectFormat: detectFormat,
		countConflicts: countConflicts,
		mergeConfigs: mergeConfigs
	};
})();
