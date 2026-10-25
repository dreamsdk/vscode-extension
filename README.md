# DreamSDK for Visual Studio Code

Create Sega Dreamcast projects with [DreamSDK](https://dreamsdk.org) (KallistiOS) in
Visual Studio Code, with build, run and GDB debugging support.

This extension is the Visual Studio Code counterpart of the DreamSDK
Code::Blocks wizard (`codeblocks/src/plugins/scriptedwizard/resources/dc/wizard.script`).
The debugging setup follows the
[Visual Studio Code guide on dreamcast.wiki](https://dreamcast.wiki/Visual_Studio_Code).

## Requirements

- Windows, with DreamSDK installed (`DREAMSDK_HOME` set, or the `dreamsdk.homeDir` setting).
- The [C/C++ extension](https://marketplace.visualstudio.com/items?itemName=ms-vscode.cpptools)
  from Microsoft, for IntelliSense and debugging.
- Dreamcast Tool (dc-tool) configured in DreamSDK Manager, to run and debug on a real Dreamcast.

## Creating a project

Run **DreamSDK: New Sega Dreamcast Project...** from the Command Palette, or use
**File > New File...**. The wizard asks for the same information as the Code::Blocks wizard:

1. the project name,
2. the folder to create the project in,
3. the language (C or C++),
4. the settings: embedded resources (romdisk, `/rd`) and virtual CD-ROM (CDFS redirection, `/cd`),
5. the KallistiOS libraries to use (KallistiOS Ports and addons installed with DreamSDK Manager;
   libraries marked by `(!)` are not recognized by DreamSDK Manager).

The library list is computed directly from the kos-ports tree and
`etc/dreamsdk/kos-libraries.conf`, using the same rules as DreamSDK Manager, so the
"Export library information" option of the Code::Blocks integration is not needed.

## Generated project

| File | Purpose |
| --- | --- |
| `main.c` / `main.cpp` | Starting point, with `#include` lines for the selected libraries |
| `Makefile` | Debug and Release configurations, romdisk and CD-ROM image generation, `run` and `debug` targets |
| `romdisk/` | Files embedded in the program, available through `/rd` |
| `cd_root/` | Files of the virtual CD-ROM, available through `/cd` with dc-tool |
| `.vscode/tasks.json` | Build, Rebuild, Run on Dreamcast and Clean tasks |
| `.vscode/launch.json` | "Debug on Dreamcast (dc-tool)" configuration (GDB through dc-tool on `localhost:2159`) |
| `.vscode/c_cpp_properties.json` | IntelliSense configuration for KallistiOS |

All commands run in the DreamSDK environment through `dreamsdk-runner`, as with
Code::Blocks. The output goes to `bin/<Config>/<name>.elf` and objects to `obj/<Config>/`.

- **Build**: `Ctrl+Shift+B` (Debug), or run the `Build (Release)` task.
- **Run**: run the `Run on Dreamcast (Debug)` or `Run on Dreamcast (Release)` task.
- **Debug**: press `F5`. The Debug build calls `gdb_init()` at startup, so put breakpoints
  after that line. Power on the Dreamcast with the dcload disc first.

## Development

The extension is written in plain JavaScript (checked with `// @ts-check`) and has no
dependencies.

- Run it: open this folder in Visual Studio Code and press `F5` (**Run Extension**).
- Test it: `npm test`, or without Node.js installed, use the Node.js runtime bundled with Visual Studio Code:
  `set ELECTRON_RUN_AS_NODE=1 && "C:\Program Files\Microsoft VS Code\Code.exe" --test test\template.test.js test\libraries.test.js test\generator.test.js`
- Package it: `powershell -ExecutionPolicy Bypass -File tools\package.ps1 [-OutputDirectory <dir>]`
  produces `dreamsdk-<version>.vsix` without Node.js (`npx @vscode/vsce package` works too).
  The extension is only distributed with DreamSDK, not on a marketplace.

## License

GPL-3.0-or-later, like DreamSDK.
