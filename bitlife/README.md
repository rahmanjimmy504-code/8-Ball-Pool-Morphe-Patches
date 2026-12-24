# BitLife Morphe Patches (separate bundle)

Morphe patches for **BitLife - Life Simulator** (`com.candywriter.bitlife`),
published as a **separate bundle** from the Vector patches in this repository
root: its own Gradle build (`bitlife/`), its own `.mpp` release assets
(`bitlife-v*` tags), and its own `patches-bundle.json` / `patches-list.json`
in this directory. In Morphe Manager, add this bundle separately from the
Vector bundle:

- BitLife bundle JSON: `https://raw.githubusercontent.com/rahmanjimmy504-code/Vector-Morphe-Patches/main/bitlife/patches-bundle.json`

## Status

Scaffold only. The build pipeline (patch discovery, patch-list generation,
CI, manual release workflow) is in place with a placeholder patch; the real
patches are derived from an analysis of the BitLife app files:

- mod menu (god-mode stats/money editors),
- premium unlock,
- no ads,

scoped to whatever the analyzed version's code actually allows (BitLife is a
Unity app; some checks live in native code and cannot be patched from smali —
see the analysis notes that will be added alongside the first real patches).

## Building

```bash
cd bitlife
./gradlew buildAndroid generatePatchesList
```

## Releasing

`.github/workflows/bitlife.yml`: pushes/PRs touching `bitlife/**` only verify
the build. Publishing is manual (`workflow_dispatch`, optional version input;
default is `version` in `bitlife/gradle.properties`). The workflow builds the
bundle, creates the `bitlife-v<version>` GitHub release with the `.mpp`
asset, and commits the updated `patches-bundle.json` / `patches-list.json`
(`[skip ci]`).

The whole `bitlife/` directory is a standalone Gradle build, so it can be
moved into its own repository unchanged if desired.
