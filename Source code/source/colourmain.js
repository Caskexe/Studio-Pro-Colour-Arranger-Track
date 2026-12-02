// colourmain.js
// Colour Arranger Track for Studio Pro.
// Two commands live in this file:
//   Colour Arranger Track          colours matching Arranger Track sections, no dialog
//   Colour Arranger Track Settings  rule editor with import and export
//
// All matching logic is in colourcore.js. This file only talks to the host.
// Colours are written with functions.colorizeEvent(). Names, positions,
// lengths and every other event property are left alone.

include_file("colourcore.js");

var kPackageID = "CASKaudio.ColourArrangerTrack";
var kSettingsForm = "ArrangementColourRulesDialog";
var kWebsiteURL = "https://cask.zone";
var kGithubURL = "https://github.com/Caskexe/Studio-Pro-Colour-Arranger-Track";
var kStoreDir = "local://$USERCONTENT/Scripts/Colour Arranger Track";
var kStoreFile = "rules.xml";
var kBackupFile = "rules (unreadable).xml";

// ----------------------------------------------------------------------
// Text file helpers (documented Host.IO calls only)
// ----------------------------------------------------------------------

function readTextFile(url)
{
	var file = Host.IO.openTextFile(url);
	if (!file)
		return null;
	var lines = [];
	while (!file.endOfStream)
		lines.push(file.readLine());
	file.close();
	return lines.join("\n");
}

function writeTextFile(url, lines)
{
	var file = Host.IO.createTextFile(url);
	if (!file)
		return false;
	for (var i = 0; i < lines.length; i++)
		file.writeLine(lines[i]);
	file.close();
	return true;
}

// Makes sure a path ends in the wanted extension.
function withExtension(path, ext)
{
	var name = String(path.name);
	var tail = "." + ext;
	if (name.length > tail.length && name.toLowerCase().lastIndexOf(tail) === name.length - tail.length)
		return path;
	path.ascend();
	path.descend(name + tail);
	return path;
}

// ----------------------------------------------------------------------
// Persistent store: the rules live in the user content folder, so they
// survive restarts and are shared by both commands.
// ----------------------------------------------------------------------

var AECStore = {

	folder: function ()
	{
		return Host.Url(kStoreDir, true);
	},

	file: function (name)
	{
		var url = Host.Url(kStoreDir, true);
		url.descend(name);
		return url;
	},

	// Creating a file builds any missing parent folders, so a throwaway file
	// is written and removed. This is the same approach the Marker Creator uses.
	ensureFolder: function ()
	{
		var probe = Host.Url(kStoreDir);
		probe.descend("__tmp__");
		var f = Host.IO.createTextFile(probe);
		if (f)
		{
			f.close();
			Host.IO.File(probe).remove();
		}
	},

	// Returns { config, notice }. A notice is a message for the user.
	load: function ()
	{
		var empty = AEC.newConfig();
		var url = null;
		try
		{
			url = this.file(kStoreFile);
			if (!Host.IO.File(url).exists())
				return { config: empty, notice: null };

			var text = readTextFile(url);
			var parsed = AEC.parseAny(text);
			if (parsed.ok)
				return { config: parsed.config, notice: null };

			// Keep the unreadable file, so nothing is lost silently.
			try { Host.IO.File(url).copyTo(this.file(kBackupFile)); } catch (e1) {}
			return {
				config: empty,
				notice: "The saved colour rules could not be read, so the rule list starts empty.\n\n" +
					parsed.error + "\n\nThe original file was kept as \"" + kBackupFile + "\" in the same folder."
			};
		}
		catch (e)
		{
			return { config: empty, notice: "The saved colour rules could not be loaded: " + e };
		}
	},

	// Returns { ok, error }.
	save: function (config)
	{
		try
		{
			this.ensureFolder();
			var url = this.file(kStoreFile);
			if (!writeTextFile(url, AEC.toXmlLines(config)))
				return { ok: false, error: "The rules file could not be created." };
			if (!Host.IO.File(url).exists())
				return { ok: false, error: "The rules file was not found after saving." };
			return { ok: true };
		}
		catch (e)
		{
			return { ok: false, error: String(e) };
		}
	}
};

// ----------------------------------------------------------------------
// Command 1: Colour Arranger Track
// ----------------------------------------------------------------------

function ColourEventsTask()
{
	this.interfaces = [Host.Interfaces.IEditTask];

	this.prepareEdit = function (context)
	{
		return Host.Results.kResultOk;
	};

	this.performEdit = function (context)
	{
		var functions = context.functions;
		if (!functions)
		{
			Host.GUI.alert("Colour Arranger Track could not reach Studio Pro's edit functions, so nothing was changed.");
			return Host.Results.kResultFailed;
		}

		// Only the Arranger Track is ever read. Every other track is ignored.
		var arrangerTrack = null;
		try
		{
			var arranger = context.editor.model.arranger;
			arrangerTrack = arranger.getArrangerTrack();
		}
		catch (eArr) {}
		if (!arrangerTrack)
		{
			Host.GUI.alert("The Arranger Track could not be reached, so nothing was changed.\n\n" +
				"Only Arranger Track sections are ever coloured, and no other track is used as a substitute.");
			return Host.Results.kResultFailed;
		}
		if (typeof arrangerTrack.createIterator !== "function")
		{
			Host.GUI.alert("This version of Studio Pro does not let scripts list the sections on the Arranger Track, so nothing was changed.\n\n" +
				"Only Arranger Track sections are ever coloured, and no other track is used as a substitute.");
			return Host.Results.kResultFailed;
		}

		var loaded = AECStore.load();
		if (loaded.notice)
			Host.GUI.alert(loaded.notice);
		var config = loaded.config;
		var matcher = AEC.buildMatcher(config);

		if (matcher.activeRules === 0)
		{
			Host.GUI.alert("There are no colour rules to apply yet.\n\n" +
				"Run \"Colour Arranger Track Settings\" (Find Command, Keyboard Shortcuts or the Track menu) and add a rule first.");
			return Host.Results.kResultOk;
		}

		var n = { checked: 0, matched: 0, recoloured: 0, unchanged: 0, failed: 0 };
		var scanError = null;

		// One undo step for the whole run. Rolled back if nothing changed or
		// something went wrong part way, so the arrangement is never left half done.
		functions.beginMultiple("Colour Arranger Track");
		var rollBack = true;
		try
		{
			{
				var eventIter = arrangerTrack.createIterator();
				var event;
				while ((event = eventIter.next()))
				{
					n.checked++;

					var name = "";
					try { name = event.name; } catch (e1) {}

					var hit = matcher.find(name);
					if (!hit)
						continue;
					n.matched++;

					// A colour of 0 means the event has no custom colour, so it
					// is never treated as already correct.
					var current = 0;
					try { current = event.color; } catch (e2) {}
					if (current && AEC.sameHostColour(current, hit.hostColour))
					{
						n.unchanged++;
						continue;
					}

					try
					{
						functions.colorizeEvent(event, hit.hostColour);
						n.recoloured++;
					}
					catch (e3)
					{
						n.failed++;
					}
				}
			}
			rollBack = (n.recoloured === 0);
		}
		catch (e)
		{
			scanError = e;
			rollBack = true;
		}
		functions.endMultiple(rollBack);

		if (scanError)
		{
			Host.GUI.alert("Colouring stopped because of an error, and all changes from this run were undone.\n\n" + scanError);
			return Host.Results.kResultFailed;
		}

		Host.Console.writeLine("Colour Arranger Track: checked " + n.checked + ", matched " + n.matched +
			", recoloured " + n.recoloured + ", already correct " + n.unchanged + ", failed " + n.failed);

		this.report(config, matcher, n);
		return Host.Results.kResultOk;
	};

	// Quiet runs are allowed once the summary is switched off in the settings.
	// Problems and empty results are always reported.
	this.report = function (config, matcher, n)
	{
		var problem = (n.matched === 0 || n.failed > 0 || matcher.ignoredRules > 0);
		if (!config.showSummary && !problem)
			return;

		var text;
		if (n.checked === 0)
			text = "There are no sections on the Arranger Track to colour.";
		else if (n.matched === 0)
			text = "No Arranger Track sections matched any of the " + matcher.activeRules + " colour rule(s), so nothing was changed.\n\n" +
				"Sections checked: " + n.checked + "\n\nCheck the match patterns and match types in the settings.";
		else
		{
			text = "Sections checked: " + n.checked + "\n" +
				"Matched a rule: " + n.matched + "\n" +
				"Recoloured: " + n.recoloured + "\n" +
				"Already the right colour: " + n.unchanged + "\n" +
				"No matching rule: " + (n.checked - n.matched);
			if (n.failed > 0)
				text += "\n\nCould not be recoloured: " + n.failed + " (they may be locked).";
		}
		if (matcher.ignoredRules > 0)
			text += "\n\n" + matcher.ignoredRules + " invalid rule(s) were ignored.";

		Host.GUI.alert("Colour Arranger Track\n\n" + text);
	};
}

function createColourEventsTask()
{
	return new ColourEventsTask();
}

// ----------------------------------------------------------------------
// Command 2: Colour Arranger Track Settings (rule editor dialog)
// ----------------------------------------------------------------------

function ColourSettingsTask()
{
	this.interfaces = [
		Host.Interfaces.IEditTask,
		Host.Interfaces.IController,
		Host.Interfaces.IParamObserver,
		Host.Interfaces.IObserver
	];

	this.config = AEC.newConfig();
	this.selected = -1;
	this.syncing = false;
	this.busy = false;
	this.lastHex = "#FF5733";

	var kButtons = [
		"AddBtn", "UpdateBtn", "DeleteBtn", "MoveUpBtn", "MoveDownBtn",
		"ImportReplaceBtn", "ImportMergeBtn", "ExportTxtBtn", "ExportXmlBtn",
		"WebsiteBtn", "GithubBtn"
	];

	// ---- lifecycle -----------------------------------------------------

	this.prepareEdit = function (context)
	{
		var loaded = AECStore.load();
		this.config = loaded.config;
		if (loaded.notice)
			Host.GUI.alert(loaded.notice);

		this.selected = -1;
		this.buildParams();
		this.refreshList(-1);

		Host.Signals.advise(this.RuleList, this);
		try
		{
			Host.GUI.runDialog(Host.GUI.Themes.getTheme(kPackageID), kSettingsForm, this);
		}
		finally
		{
			Host.Signals.unadvise(this.RuleList, this);
			this.paramList.controller = null;
		}

		// Nothing is left to perform. Every change was saved as it was made.
		return Host.Results.kResultFalse;
	};

	this.performEdit = function (context)
	{
		return Host.Results.kResultOk;
	};

	this.buildParams = function ()
	{
		var pl = Host.Classes.createInstance("CCL:ParamList");
		pl.controller = this;
		this.paramList = pl;

		this.PatternText = pl.addString("PatternText");
		this.PatternText.string = "";

		this.MatchType = pl.addList("MatchType");
		for (var i = 0; i < AEC.MATCH_TYPES.length; i++)
			this.MatchType.appendString(AEC.MATCH_TYPES[i]);
		this.MatchType.value = 1;

		this.HexText = pl.addString("HexText");
		this.RuleColor = pl.addColor("RuleColor");
		try { this.RuleColor.palette = Host.Engine.TrackColorPalette; } catch (e) {}
		this.setColour(this.lastHex);

		for (var b = 0; b < kButtons.length; b++)
			this[kButtons[b]] = pl.addInteger(0, 1, kButtons[b]);

		this.CaseSensitive = pl.addInteger(0, 1, "CaseSensitive");
		this.ShowSummary = pl.addInteger(0, 1, "ShowSummary");
		this.syncSettingParams();

		this.RuleList = Host.Classes.createInstance("Host:ListViewModel");
		this.RuleList.columns.addColumn(40, "#", "order", 30, 1);
		this.RuleList.columns.addColumn(250, "Match Pattern", "pattern", 50, 1 | 64);
		this.RuleList.columns.addColumn(100, "Match Type", "match", 50, 1);
		this.RuleList.columns.addColumn(90, "Colour", "colour", 50, 1);
	};

	this.findParameter = function (name)
	{
		return this.paramList ? this.paramList.findParameter(name) : null;
	};

	// ---- colour picker and HEX field stay in step -----------------------

	this.setColour = function (hex)
	{
		this.syncing = true;
		try
		{
			this.HexText.string = hex;
			this.RuleColor.value = AEC.hexToHost(hex);
			this.lastHex = hex;
		}
		finally
		{
			this.syncing = false;
		}
	};

	this.syncSettingParams = function ()
	{
		this.syncing = true;
		try
		{
			this.CaseSensitive.value = this.config.caseSensitive ? 1 : 0;
			this.ShowSummary.value = this.config.showSummary ? 1 : 0;
		}
		finally
		{
			this.syncing = false;
		}
	};

	// ---- parameter and list events ---------------------------------------

	this.paramChanged = function (param)
	{
		if (!param || this.syncing)
			return;
		var name = param.name;

		if (name === "RuleColor")
		{
			this.setColour(AEC.hostToHex(this.RuleColor.value));
			return;
		}

		if (name === "HexText")
		{
			var hex = AEC.normaliseHex(this.HexText.string);
			if (!hex)
			{
				Host.GUI.alert("\"" + this.HexText.string + "\" is not a valid HEX colour.\n\nUse six digits such as #FF5733, or three such as #F53.");
				this.setColour(this.lastHex);
			}
			else
				this.setColour(hex);
			return;
		}

		if (name === "CaseSensitive")
		{
			this.config.caseSensitive = (this.CaseSensitive.value === 1);
			this.persist();
			return;
		}

		if (name === "ShowSummary")
		{
			this.config.showSummary = (this.ShowSummary.value === 1);
			this.persist();
			return;
		}

		// Buttons are momentary. Act on the press, then release the button.
		if (param.value !== 1)
			return;
		for (var b = 0; b < kButtons.length; b++)
		{
			if (kButtons[b] === name)
			{
				param.value = 0;
				this.runButton(name);
				return;
			}
		}
	};

	this.runButton = function (name)
	{
		if (name === "AddBtn") this.addRule();
		else if (name === "UpdateBtn") this.updateRule();
		else if (name === "DeleteBtn") this.deleteRule();
		else if (name === "MoveUpBtn") this.moveRule(-1);
		else if (name === "MoveDownBtn") this.moveRule(1);
		else if (name === "ImportReplaceBtn") this.importRules("replace");
		else if (name === "ImportMergeBtn") this.importRules("merge");
		else if (name === "ExportTxtBtn") this.exportRules("txt");
		else if (name === "ExportXmlBtn") this.exportRules("xml");
		else if (name === "WebsiteBtn") this.openLink(kWebsiteURL);
		else if (name === "GithubBtn") this.openLink(kGithubURL);
	};

	// Opens a web page in the default browser with the documented openUrl call.
	this.openLink = function (address)
	{
		try
		{
			Host.GUI.openUrl(Host.Url(address, true));
		}
		catch (e)
		{
			Host.GUI.alert("The link could not be opened. You can visit it yourself:\n\n" + address);
		}
	};

	// Selecting a row loads that rule into the editor fields.
	this.notify = function (subject, msg)
	{
		if (this.busy || subject !== this.RuleList)
			return;
		try
		{
			var items = this.RuleList.getSelectedItems();
			if (!items)
				return;
			var it = items.newIterator();
			if (it.done())
				return;
			var item = it.next();
			if (!item || !item.details)
				return;
			var index = Number(item.details.index);
			if (index >= 0 && index < this.config.rules.length)
			{
				this.selected = index;
				this.loadEditor(this.config.rules[index]);
			}
		}
		catch (e) {}
	};

	this.loadEditor = function (rule)
	{
		this.PatternText.string = rule.pattern;
		for (var i = 0; i < AEC.MATCH_TYPES.length; i++)
			if (AEC.MATCH_TYPES[i] === rule.matchType)
				this.MatchType.value = i;
		this.setColour(rule.colour);
	};

	// ---- list display --------------------------------------------------

	this.refreshList = function (selectIndex)
	{
		this.busy = true;
		try
		{
			var list = this.RuleList;
			while (list.itemCount > 0)
				list.removeItem(list.getItem(0));

			for (var i = 0; i < this.config.rules.length; i++)
			{
				var r = this.config.rules[i];
				var item = list.newItem(i);
				item.details.index = i;
				item.details.order = String(i + 1);
				item.details.pattern = r.pattern;
				item.details.match = r.matchType;
				item.details.colour = r.colour;
				list.addItem(item);
			}
			list.changed();

			this.selected = -1;
			if (selectIndex >= 0 && selectIndex < this.config.rules.length)
			{
				this.selected = selectIndex;
				try { list.itemView.setFocusItem(selectIndex, true); } catch (e) {}
			}
		}
		finally
		{
			this.busy = false;
		}
	};

	this.persist = function ()
	{
		var result = AECStore.save(this.config);
		if (!result.ok)
			Host.GUI.alert("The colour rules could not be saved.\n\n" + result.error);
		return result.ok;
	};

	// ---- rule editing ----------------------------------------------------

	// Reads and validates the editor fields. Returns a rule or null.
	this.readEditor = function ()
	{
		var typeIndex = this.MatchType.value;
		var type = AEC.MATCH_TYPES[typeIndex];
		var hex = AEC.normaliseHex(this.HexText.string);
		var made = AEC.makeRule(this.PatternText.string, type, hex ? hex : this.HexText.string);
		if (!made.rule)
		{
			Host.GUI.alert(made.error);
			return null;
		}
		return made.rule;
	};

	this.addRule = function ()
	{
		var rule = this.readEditor();
		if (!rule)
			return;
		if (this.config.rules.length >= AEC.MAX_RULES)
		{
			Host.GUI.alert("The rule limit of " + AEC.MAX_RULES + " has been reached.");
			return;
		}
		var dup = AEC.findDuplicate(this.config, rule, -1);
		if (dup !== -1)
		{
			Host.GUI.alert("Rule " + (dup + 1) + " already uses this pattern and match type.\n\nSelect it in the list and use Update Selected Rule to change its colour.");
			this.refreshList(dup);
			return;
		}
		this.config.rules.push(rule);
		this.persist();
		this.refreshList(this.config.rules.length - 1);
	};

	this.updateRule = function ()
	{
		if (this.selected < 0 || this.selected >= this.config.rules.length)
		{
			Host.GUI.alert("Select a rule in the list first.");
			return;
		}
		var rule = this.readEditor();
		if (!rule)
			return;
		var dup = AEC.findDuplicate(this.config, rule, this.selected);
		if (dup !== -1)
		{
			Host.GUI.alert("Rule " + (dup + 1) + " already uses this pattern and match type.");
			return;
		}
		this.config.rules[this.selected] = rule;
		this.persist();
		this.refreshList(this.selected);
	};

	this.deleteRule = function ()
	{
		if (this.selected < 0 || this.selected >= this.config.rules.length)
		{
			Host.GUI.alert("Select a rule in the list first.");
			return;
		}
		var rule = this.config.rules[this.selected];
		var answer = Host.GUI.ask("Delete the rule for \"" + rule.pattern + "\" (" + rule.matchType + ")?");
		if (answer !== Host.GUI.Constants.kYes)
			return;
		this.config.rules.splice(this.selected, 1);
		this.persist();
		var next = Math.min(this.selected, this.config.rules.length - 1);
		this.refreshList(next);
	};

	this.moveRule = function (delta)
	{
		var from = this.selected;
		var to = from + delta;
		if (from < 0 || from >= this.config.rules.length)
		{
			Host.GUI.alert("Select a rule in the list first.");
			return;
		}
		if (to < 0 || to >= this.config.rules.length)
			return;
		var moved = this.config.rules[from];
		this.config.rules[from] = this.config.rules[to];
		this.config.rules[to] = moved;
		this.persist();
		this.refreshList(to);
	};

	// ---- import and export ---------------------------------------------

	this.makeSelector = function ()
	{
		var fs = Host.Classes.createInstance("CCL:FileSelector");
		try
		{
			AECStore.ensureFolder();
			fs.setFolder(AECStore.folder());
		}
		catch (e) {}
		return fs;
	};

	this.exportRules = function (format)
	{
		var fs = this.makeSelector();
		fs.addFilter({ extension: format, description: format === "xml" ? "XML Files" : "Text Files" });
		fs.setFileName("Colour Arranger Track rules." + format);
		if (fs.runSave("Export Colour Rules as " + format.toUpperCase()) !== 1)
			return;

		var path = fs.getPath();
		if (!path)
			return;
		path = withExtension(path, format);

		var lines = (format === "xml") ? AEC.toXmlLines(this.config) : AEC.toTxtLines(this.config);
		var ok = false;
		try { ok = writeTextFile(path, lines) && Host.IO.File(path).exists(); } catch (e) {}
		if (!ok)
		{
			Host.GUI.alert("The file could not be written. Check that the location is writable and try again.");
			return;
		}
		Host.GUI.alert("Exported " + this.config.rules.length + " rule(s) to " + path.name + ".");
	};

	this.importRules = function (mode)
	{
		var fs = this.makeSelector();
		fs.addFilter({ extension: "txt", description: "Text Files" });
		fs.addFilter({ extension: "xml", description: "XML Files" });
		if (fs.runOpen("Import Colour Rules") !== 1)
			return;

		var path = fs.getPath();
		if (!path)
			return;

		var text = null;
		try { text = readTextFile(path); } catch (e) {}
		if (text === null)
		{
			Host.GUI.alert("Import failed.\n\nThe file \"" + path.name + "\" could not be opened.");
			return;
		}

		var parsed = AEC.parseAny(text);
		if (!parsed.ok)
		{
			Host.GUI.alert("Import failed.\n\n" + parsed.error);
			return;
		}

		var imported = parsed.config;
		var skippedNote = "";
		if (parsed.skipped.length > 0)
			skippedNote = "\n\n" + parsed.skipped.length + " invalid entr" + (parsed.skipped.length === 1 ? "y" : "ies") + " in the file will be skipped. First problem: " +
				parsed.skipped[0].where + ": " + parsed.skipped[0].reason;

		var summary;
		if (mode === "replace")
		{
			var ask = "Replace your " + this.config.rules.length + " current rule(s) with the " + imported.rules.length +
				" rule(s) in " + path.name + " (" + parsed.format.toUpperCase() + ")?" + skippedNote +
				"\n\nYes replaces your rules. No cancels.";
			if (Host.GUI.ask(ask) !== Host.GUI.Constants.kYes)
				return;
			this.config = imported;
			summary = "Replaced your rules with " + imported.rules.length + " imported rule(s).";
		}
		else
		{
			var overwrite = false;
			var conflicts = AEC.countConflicts(this.config, imported);
			if (conflicts > 0)
			{
				var q = conflicts + " imported rule(s) already exist here with a different colour." +
					"\n\nYes uses the imported colours. No keeps your current colours.";
				overwrite = (Host.GUI.ask(q) === Host.GUI.Constants.kYes);
			}
			var merged = AEC.mergeConfigs(this.config, imported, overwrite);
			if (!merged.ok)
			{
				Host.GUI.alert("Import failed.\n\n" + merged.error);
				return;
			}
			this.config = merged.config;
			summary = "Merged " + path.name + " (" + parsed.format.toUpperCase() + "):\n" +
				merged.added + " added, " + merged.updated + " recoloured, " +
				merged.unchanged + " identical, " + merged.kept + " kept as they were." + skippedNote;
		}

		this.persist();
		this.syncSettingParams();
		this.refreshList(-1);
		Host.GUI.alert(summary);
	};
}

function createSettingsTask()
{
	return new ColourSettingsTask();
}
