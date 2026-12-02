# Fender Studio Pro: Colour Arranger Track

A script package for Fender Studio Pro that colours Arranger Track sections by name. Set your rules once, run one command, and Verse, Chorus, Bridge and the rest all pick up their colours.

The full source is in the `Source code` folder.

Only the Arranger Track is ever read. Events on audio, instrument, marker, chord and video tracks are never touched, even when their names match a rule. Names, positions and lengths are never changed either. Only colours are.

<img width="642" height="628" alt="Colour arranger track screenshot" src="https://github.com/user-attachments/assets/35c18c3d-9f39-4d67-8974-9879cf8cd706" />

## Installation

1. Close Studio Pro.
2. Copy `ColourArrangerTrack.package` into `C:\Program Files\Fender\Studio Pro 8\Scripts\`. Windows may ask for administrator rights.
3. Start Studio Pro.

To rebuild the package from source, double-click `Build Package.bat`. It writes a fresh `ColourArrangerTrack.package` next to the batch file.

DON'T FORGET: When you update Studio Pro, it removes all your scripts from the Scripts folder!


## Setting up your rules

Run **Colour Arranger Track Settings** (Find Command, or the Scripts menu).

- **Match pattern** is the text to look for in a section name.
- **Match type** is Exact (the whole name), Contains (anywhere in the name) or Starts With (the beginning).
- **Colour** can be picked with the colour box or typed as a HEX code. The two stay in step, and a bad HEX code is refused.
- **Add rule** adds a new rule. Select a rule in the list to edit it, then press **Update rule**. **Delete** asks first. **Move Up** and **Move Down** change the order.
- **Case sensitive** is off by default.
- **Show summary after colouring** turns the result message on or off. Problems are always reported.
- **CASK.zone** and **GitHub Repository** open my website and this project's page in your browser.

Rules save as you work.

## Colouring

Run **Colour Arranger Track**. Every matching section gets its colour in one undo step, and you get a short summary. If nothing matches, it says so and changes nothing.

## Keyboard shortcut

Open Studio Pro's Keyboard Shortcuts, find the category **Colour Arranger Track**, select **Colour Arranger Track** and press your keys.

## When rules overlap

The most specific rule wins:

1. Match type: Exact, then Starts With, then Contains.
2. A longer pattern beats a shorter one of the same match type.
3. If it's still a tie, the rule higher in the list wins.

## Import and export

Both are in the settings dialog. Export writes TXT or XML. Import takes either and works out the format from the file's contents, not its extension.

- **Import and Replace** swaps your rules for the file's, after asking.
- **Import and Merge** adds new rules to the end of your list. If an imported rule already exists with a different colour, you're asked whether to overwrite it. Your settings are left alone.
- A damaged or unrelated file gives an error and changes nothing. Invalid entries inside an otherwise good file are skipped and counted.

`Example Rules.xml` is a ready-made set of 10 common song-section rules (Intro, Verse, Chorus, Bridge, Outro and a few more). Load it with Import and Replace.

TXT format:

```
ArrangementEventColours TXT version 1
caseSensitive=0
showSummary=1
1|Exact|#FF5733|Verse
2|Exact|#00FF00|Chorus
```

The fields are order, match type, HEX colour and pattern. The pattern comes last, so it can contain `|`.

XML format:

```
<ArrangementEventColours version="1" caseSensitive="0" showSummary="1">
	<Rule order="1" matchType="Exact" colour="#FF5733" pattern="Verse"/>
</ArrangementEventColours>
```

## Technical notes

- The Arranger Track comes from `context.editor.model.arranger.getArrangerTrack()`. Its sections are read with `createIterator()` and coloured with `colorizeEvent`. The scripting reference documents `getArrangerTrack()` but doesn't list `createIterator()` on that handle. If your version of Studio Pro lacks it, the command stops with a message and changes nothing. It never falls back to other tracks.
- Studio Pro stores colours as `0xAABBGGRR`. The script converts to and from HEX.
- Scripts have no settings store that survives a restart, so rules are saved as `rules.xml` in `Scripts/Colour Arranger Track` inside the user content folder. A file that can't be read is copied to `rules (unreadable).xml` before anything is overwritten.
- The API has no project-open hook, so colouring runs only when you trigger the command.
- Sections that already have the right colour aren't written again.

## Testing

The `tests` folder holds a Node test suite that runs the real script files against a simulated Studio Pro host. Run `node tests/run-tests.js source ColourArrangerTrack.package`. It can't replace a run in Studio Pro itself, so work through this once after installing:

- [ ] Package loads and both commands appear
- [ ] Settings dialog opens
- [ ] Add, edit and delete a rule
- [ ] Colour picker and HEX field stay in step; invalid HEX is refused
- [ ] Exact, Contains and Starts With each behave
- [ ] Case-insensitive by default; the case-sensitive option works
- [ ] Overlapping rules follow the priority above
- [ ] The command colours Arranger Track sections without touching names or positions
- [ ] Matching events on audio and instrument tracks stay untouched
- [ ] A run with no matches reports it and changes nothing
- [ ] TXT and XML export then import give the same rules
- [ ] Bad files give an error and change nothing
- [ ] Undo reverts a whole run in one step

## Support My Work

Donations are optional, and there is no expectation to give. If you find my tools useful and want to say thanks, these are the easiest ways to do it:

- [Ko-fi](https://ko-fi.com/caskexe)
- [Buy Me a Coffee](https://buymeacoffee.com/caskexe)
- [PayPal](https://www.paypal.com/donate/?hosted_button_id=TGX3Q6GHFVZXU)

**Crypto**

- Litecoin (LTC): `MLopHqV7ZBXW67ey4DPMhGWGa3pGan5ZSJ`
- Bitcoin (BTC): `3GaR1skLQapxSvaCSMaJNvQr9QD3rbp1AR`

**Music**

If you enjoy synthwave, retrowave or 80s pop, you can listen to and buy my music on Bandcamp:

- [HELIXIRx](https://helixirx.bandcamp.com/)
- [Empty Triangles](https://emptytriangles.bandcamp.com/)
- [Sunsetron](https://sunsetron.bandcamp.com/)
