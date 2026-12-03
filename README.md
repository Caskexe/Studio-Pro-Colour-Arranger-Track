# Fender Studio Pro: Colour Arranger Track

A simple script package for Fender Studio Pro that automatically colours Arranger Track sections based on their names. Set up your rules for things like Verse, Chorus, Bridge and Intro, then run the script to apply them.

I originally made this as a replacement for the event-colouring feature in **Color Toolbar**, which was perfect for the transition to Studio Pro. I now use and recommend **Pro Navigator**, but if you're coming from Color Toolbar and miss its event colour feature, this should do the job.

The full source code is included in the `Source code` folder.

I have only tested with Studio Pro 8 on Windows 10, but scripts should work across all platforms.

<img width="642" height="628" alt="Colour arranger track screenshot" src="https://github.com/user-attachments/assets/35c18c3d-9f39-4d67-8974-9879cf8cd706" />

## Installation

1. Close Studio Pro.
2. Copy `ColourArrangerTrack.package` into `C:\Program Files\Fender\Studio Pro 8\Scripts\`.
3. Start Studio Pro.

To rebuild the package, double-click `Build Package.bat` in the source folder.

**Note:** Studio Pro updates remove scripts from the Scripts folder, so you'll need to copy the package back after updating.

## Usage

Open the Find Command window or Scripts menu and run **Colour Arranger Track Settings**.

From there, you can create rules using:

- **Exact** – matches the entire section name.
- **Contains** – matches text anywhere in the name.
- **Starts With** – matches text at the beginning.

Choose a colour using the colour picker or enter a HEX code. You can also change rule order, enable case-sensitive matching and import or export your rules.

Once your rules are set up, run **Colour Arranger Track** to apply them.

Each run is a single undoable action. Only Arranger Track section colours are changed. Names, positions and lengths remain untouched.

## Rule priority

If multiple rules match the same section, the most specific rule takes priority:

1. Exact matches
2. Starts With
3. Contains

For rules of the same type, the longer pattern wins. If there's still a tie, the rule higher in the list takes priority.

## Import and export

Rules can be imported and exported as TXT or XML files.

I've also included `Example Rules.xml`, containing 10 common arrangement sections to get you started.

## Support My Work

If you find my tools useful and want to support their development, donations are always appreciated but entirely optional.

- [Ko-fi](https://ko-fi.com/caskexe)
- [Buy Me a Coffee](https://buymeacoffee.com/caskexe)
- [PayPal](https://www.paypal.com/donate/?hosted_button_id=TGX3Q6GHFVZXU)

**Crypto**

- Litecoin (LTC): `MLopHqV7ZBXW67ey4DPMhGWGa3pGan5ZSJ`
- Bitcoin (BTC): `3GaR1skLQapxSvaCSMaJNvQr9QD3rbp1AR`

**Music**

If you're into synthwave, retrowave or 80s pop, you can find my music on Bandcamp:

- [HELIXIRx](https://helixirx.bandcamp.com/)
- [Empty Triangles](https://emptytriangles.bandcamp.com/)
- [Sunsetron](https://sunsetron.bandcamp.com/)