# Changelog

## 2.4.2

- On forge-shell 2.10.1. The bottom panel is now called the console (**View › Show console**).
- **Settings › Terminal** is now **Settings › Console**, with options to show times, warnings and results in Messages; errors are always listed.
- The inspector and the console slide in over the stage.
- Double-clicking the word SETTINGS in the Settings window's title puts the window back at its default size and place.
- The icons have tighter corners.

## 2.4.1

- On forge-shell 2.9.13. **Settings › Inspector** offers tree guide styles, and inspector groups start folded.
- Tooltips are reworded to one formal style.

## 2.4.0

- On forge-shell 2.9.11. **Settings › Inspector** sets the inspector's side and width, and Settings' pages are in three groups. The inspector and the bottom panel slide in and out as drawers, and the inspector keeps its place when it redraws, folds a section or shows another part. On a new install exports start at 600 dpi (High); a resolution already chosen in **Settings › Export** is kept. Cmd+I shows or hides the inspector from inside an editor too. **Help › Cite and support…** shows how to cite NodeForge.
- **Routed wire** sits on the toolbar next to **Wire**: it draws a wire with right-angle corners, and keeps its route when moved as a whole. It is hovered and selected along its route, and an end dragged past its corner leaves no old corner behind. A plain wire is drawn straight from one point to the other, and **Draw › Right-angle wires** is gone, as routed wires do its job.
- **File › Export…** writes the schematic as SVG too, through the export window the other Forge apps share.
- The splash's schematic and scope pictures are SVG, so they stay sharp on every screen.
- **New seed** shows the new seed, and **Part details** no longer has a Showing row.

## 2.3.0

- On forge-shell 2.8.8. Exported schematic labels follow Text size.
- New splash artwork pairs an astable multivibrator with its scope traces.
- The test console recognises `file.exportOptions`.


## 2.2.2

- On forge-shell 2.8.6.
- A second click on a menu's or panel's button closes it, and it also closes when the focus moves elsewhere. A narrow scope's legend no longer lies under the header switches.
- **File › Export as › Image** is gone: **File › Export…** writes the image.
- **Exported images** have the look SK Forge figures share: thin wires, heavier part outlines, names such as *R*₁ in italics with a subscript, and text that keeps its size on paper. **File › Export…** writes an image with the options last used, and **Export with options…** opens the preview, with new options for margin, background, border, designators and values.
- **Settings › Export** now holds only what to do when a file exists and the image fonts.
- **Model library** is a table that sorts by any column; **Check** and **Remove** act on the chosen model, and importing and the makers' models open in their own windows.
- DC sweeps and Bode plots pan, zoom and fit as time plots do, each undone by itself. The runs of a parameter sweep run from faint to strong, so the last is the clearest. A point that has no operating point leaves a gap and a note in the legend. A Bode plot has one readout, with the frequency, the gain in dB and the phase, and a range can be typed while the simulation runs or is paused.
- A scope can be placed on the schematic: **Undock onto schematic** puts it there, where it pans, zooms and fits without moving the sheet, its chips open their panels, and it is saved, undone and exported with the circuit.
- Numbers are typed with their units: `4.7k`, `4k7` and `4.7 kΩ` all give 4.7 kΩ, `10u` in a capacitance gives 10 µF, and a unit of another kind, such as `5V` in a resistance, is refused with the reason in Messages. The Terminal and saved circuits keep the decimal point.
- NodeForge keeps its settings, recent files and drafts in the SK Forge folder, with the other Forge apps; an older folder is moved once. **Settings › General › App data** shows the folder, clears the cache and deletes the app's data, after asking.
- Lists of choices follow one order: values by size, a fixed set with the most used first, names from A to Z.
- A `.nfg` file shows its icon in Finder instead of a preview of its text. A Mac that has the old version installed may need the new one opened once.

## 2.2.1

## 2.2.0

- On forge-shell 2.7.34. On the desktop, Settings opens in a window of its own.
- Numbers and dates in the interface follow Settings › General › Formats. Schematics, plots, the Terminal, Messages and saved files keep the decimal point.

## 2.1.0

- On forge-shell 2.7.28. The Terminal has no Clear button; type `clear` to empty it.
- On Windows, the menu bar is the window's title bar again: drag it to move the window. The window now also gets the shell's other desktop behaviour, such as the native menu on macOS.

## 2.0.18

## 2.0.17

## 2.0.16

- The README is now a page for users, the user documents are in `documentation/user/`, and the shell is forge-shell 2.7.26.

## 2.0.15

## 2.0.14

## 2.0.13

## 2.0.12

## 2.0.11

## 2.0.10

## 2.0.9

## 2.0.8

## 2.0.7

## 2.0.6

## 2.0.5

## 2.0.4

## 2.0.3

## 2.0.2

## 2.0.1

## 2.0.0

- The first release under the new numbering, on forge-shell 2.7.4. Earlier history is not carried over.
