<picture>
  <source media="(prefers-color-scheme: dark)" srcset="documentation/images/wordmark-dark.svg">
  <img src="documentation/images/wordmark-light.svg" alt="SK NodeForge">
</picture>

# SK NodeForge

Draw a circuit and watch it run, with a SPICE-grade engine checked against ngspice.

## What it does

- **Live simulation:** draw a circuit and watch voltages and currents move on the schematic while you change values.
- **Two engines:** run a CircuitJS circuit exactly as CircuitJS1 does, or with error-controlled time steps and SPICE device models.
- **Real parts:** simulate diodes, power MOSFETs and transistors from a model library or your own `.lib` files, with temperature and self-heating.
- **Scopes:** read waveforms with triggers, cursors and measurements, plot X-Y and spectra, and listen to a trace.
- **Analyses:** find operating points, run DC, AC and parameter sweeps, Monte Carlo runs over tolerances and a power report.
- **Your files:** open CircuitJS text and XML, save as `.nfg` and export to CircuitJS, SPICE or an image.

## Get it

NodeForge has no GitHub release yet.

It is made for macOS on Apple silicon and for 64-bit Windows. Comparing results with a reference simulator needs [ngspice](https://ngspice.sourceforge.io/), an optional program that you install yourself.

## First five minutes

1. Start NodeForge and choose **File › Open example › Passive Filters › Low-Pass Filter (RC)**.
2. Press **Run** in the inspector.
3. Click the resistor and double-click its **Resistance** to type a new value.
4. Right-click the capacitor and choose **View in Scope**.
5. Save your version with **File › Save**.

## Learn more

- [User guide](documentation/user/USER-GUIDE.md)
- [Keyboard shortcuts](documentation/user/SHORTCUTS.md)
- [Terminal commands](documentation/user/CONSOLE.md)
- [File format (.nfg)](documentation/user/FILE-FORMAT.md)
- [Changelog](CHANGELOG.md)

## Credits and licence

NodeForge is designed and directed by Ioannis Kostoulis and builds on these works, detailed in [NOTICE.md](NOTICE.md):

- [forge-shell](https://github.com/ioanniskostoulis/SK-forge-shell) provides the frame: menus, tabs, panels, Terminal, dialogs and Settings.
- [Electron](https://www.electronjs.org/) and [Chromium](https://www.chromium.org/) run the desktop application.
- [CircuitJS1](https://github.com/sharpie7/circuitjs1) by Paul Falstad and Iain Sharp is the source of the CircuitJS engine, the file formats and the example circuits.
- [ngspice](https://ngspice.sourceforge.io/) is the source of the device equations and the reference for accuracy.

NodeForge is licensed under the GNU General Public License, version 2 or later ([LICENSE](LICENSE)). The NodeForge and SK NodeForge names, logo and icon are not granted by it.

## Building from source

See [Development](documentation/DEVELOPMENT.md) to run, test and package NodeForge.
