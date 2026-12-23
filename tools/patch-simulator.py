#!/usr/bin/env python3
"""Simulate the 'Bot menu (legit autoplay)' Morphe patch without Android tooling.

Reads assets/www/level.js and assets/www/index.html from a Vector 3.2.0
base.apk, applies exactly the same anchored replacements the Kotlin patch
performs, writes the patched files to --out, and verifies:
  * every anchor occurs exactly once in the untouched game files;
  * the patched level.js still parses as a valid ES module;
  * the menu script parses as a classic script and ships byte-identical.

Requires: python3 and node. Exit code 0 = all checks passed.

Usage:
    python3 tools/patch-simulator.py <path-to-base.apk> [--out DIR]
"""
import argparse
import json
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

LEVEL_JS = "assets/www/level.js"
INDEX_HTML = "assets/www/index.html"
MENU_JS_PATH = "assets/www/vector-bot-menu.js"
MENU_RESOURCE = ROOT / "patches" / "src" / "main" / "resources" / "vector-bot-menu.js"

# Mirrors VectorBotMenuPatch.kt exactly.
REPLACEMENTS = [
    (
        LEVEL_JS,
        "tries:14,depth:22,commit:5})",
        "tries:14,depth:22,commit:5,...((globalThis.__vectorBotOptions&&globalThis.__vectorBotOptions())||{})})",
        "live bot options",
    ),
    (
        LEVEL_JS,
        "}),Gu.reset(),oo=!1,",
        "}),globalThis.__vectorBotHud&&globalThis.__vectorBotHud(Ju,Ce,Jt,Ie),Gu.reset(),oo=!1,",
        "bot HUD registration",
    ),
    (
        INDEX_HTML,
        '<script type="module" src="level.js"></script>',
        '<script src="vector-bot-menu.js"></script>\n    <script type="module" src="level.js"></script>',
        "index.html level.js script tag",
    ),
]


def replace_once(source: str, anchor: str, replacement: str, what: str) -> str:
    count = source.count(anchor)
    if count == 0:
        raise SystemExit(
            f"FAIL: anchor for {what!r} not found — the patch would throw. "
            "This patch is verified against Vector 3.2.0."
        )
    if count > 1:
        raise SystemExit(
            f"FAIL: anchor for {what!r} occurs {count} times — the patch would throw (not unique)."
        )
    return source.replace(anchor, replacement, 1)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("apk", help="path to Vector 3.2.0 base.apk (from the .apks bundle)")
    ap.add_argument("--out", default="patched-www", help="output directory (default: patched-www)")
    args = ap.parse_args()

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(args.apk) as zf:
        names = set(zf.namelist())
        for needed in (LEVEL_JS, INDEX_HTML):
            if needed not in names:
                raise SystemExit(f"FAIL: {needed} missing from {args.apk}")
        files = {name: zf.read(name).decode("utf-8") for name in (LEVEL_JS, INDEX_HTML)}

    menu_js = MENU_RESOURCE.read_text(encoding="utf-8")

    for path, anchor, replacement, what in REPLACEMENTS:
        files[path] = replace_once(files[path], anchor, replacement, what)
        print(f"patched {what} in {path}")

    (out / "level.js").write_text(files[LEVEL_JS], encoding="utf-8")
    (out / "index.html").write_text(files[INDEX_HTML], encoding="utf-8")
    (out / "vector-bot-menu.js").write_text(menu_js, encoding="utf-8")

    # Verify the patched game script still parses as an ES module.
    # vm.SourceTextModule parses without executing (no dependencies needed).
    check = (
        "const vm=require('vm'),fs=require('fs');"
        "new vm.SourceTextModule(fs.readFileSync(process.argv[1],'utf8'));"
        "console.log('level.js parses OK');"
    )
    r = subprocess.run(
        ["node", "--experimental-vm-modules", "-e", check, str(out / "level.js")],
        capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit(f"FAIL: patched level.js does not parse:\n{r.stderr[:2000]}")
    print("patched level.js parses OK")

    # Verify the menu script parses.
    check_menu = (
        "const vm=require('vm'),fs=require('fs');"
        "new vm.Script(fs.readFileSync(process.argv[1],'utf8'));"
        "console.log('menu script parses OK');"
    )
    r = subprocess.run(["node", "-e", check_menu, str(out / "vector-bot-menu.js")],
                        capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit(f"FAIL: menu script does not parse:\n{r.stderr[:2000]}")
    print("menu script parses OK")
    print(f"would add {MENU_JS_PATH} ({len(menu_js.encode('utf-8'))} bytes)")

    print(json.dumps({"ok": True, "out": str(out)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
