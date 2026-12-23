package app.vectorbotmenu.patches.botmenu

import app.morphe.patcher.patch.PatchException
import app.morphe.patcher.patch.patch
import app.morphe.patcher.patch.resourceFile
import app.vectorbotmenu.patches.shared.Constants.COMPATIBILITY_VECTOR

private const val LEVEL_JS = "assets/www/level.js"
private const val INDEX_HTML = "assets/www/index.html"
private const val MENU_JS_PATH = "assets/www/vector-bot-menu.js"
private const val MENU_JS_RESOURCE = "vector-bot-menu.js"

/**
 * Adds a floating "Bot" mod menu to Vector.
 *
 * Vector 3.2.0 already ships its own planner bot inside `level.js` — the same
 * bot the developers use to verify levels are completable. In the stock game
 * it is only reachable from the hidden editor toolbar ("Bot" button / `?bot`
 * URL flag, gated behind dev cheats). This patch:
 *
 * 1. Spreads the menu's tuning options (`globalThis.__vectorBotOptions()`,
 *    whitelisted keys only: tries/depth/commit/grain/budget/aim/ride/detour/
 *    chaseCap/retries/patience/mark/keep) into the live bot call, after the
 *    shipped `tries:14, depth:22, commit:5` defaults so the menu wins.
 *    It also raises the planner's trick score weight (18k → 40k, above the
 *    25k bonus-cube weight): shipped, a cube literally outbids a trick gate,
 *    so on lines where both cannot be earned the bot systematically skipped
 *    tricks. The bot plays with the game's own inputs only — it never teleports,
 *    grants pickups or otherwise edits run state. Budget 0 (the menu default)
 *    disables the bot's state-rewind after death, i.e. legit first-try play.
 * 2. Registers the freshly created bot/hero/world/level with the menu
 *    (`globalThis.__vectorBotHud(Ju, Ce, Jt, Ie)`) right after the driver is
 *    created, so the menu can show live stats and auto-enable the bot.
 * 3. Adds `assets/www/vector-bot-menu.js` and loads it from `index.html`
 *    before the deferred `level.js` module, so the globals above exist
 *    before the first run is created.
 *
 * Every replacement is anchor-checked: the anchor must occur exactly once,
 * otherwise the patch throws instead of half-patching the game.
 */
@Suppress("unused")
val vectorBotMenuPatch = patch(
    name = "Bot menu (legit autoplay)",
    description = "Adds a mod menu that lets the game's own planner bot play any level legitimately: " +
        "real inputs only, aims for every cube/trick/coin, rides platforms and speed boosts, " +
        "and (with rewind budget 0) never rolls back state after death.",
    default = true
) {
    compatibleWith(COMPATIBILITY_VECTOR)

    execute {
        fun replaceOnce(source: String, anchor: String, replacement: String, what: String): String {
            val first = source.indexOf(anchor)
            if (first < 0) {
                throw PatchException(
                    "Vector bot menu patch: anchor for $what not found. " +
                        "This patch is verified against Vector 3.2.0; the game file layout has changed."
                )
            }
            if (source.indexOf(anchor, first + 1) >= 0) {
                throw PatchException(
                    "Vector bot menu patch: anchor for $what is not unique. " +
                        "This patch is verified against Vector 3.2.0."
                )
            }
            return source.substring(0, first) + replacement + source.substring(first + anchor.length)
        }

        // 1 + 2. Patch the bundled game script.
        // NOTE: existing files we read must use copy=true (the default) so the
        // patcher extracts them from the APK first. copy=false only returns a
        // path in the working directory without decoding — with on-request
        // decoding (Morphe Manager) that file does not exist yet and readText
        // fails with FileNotFoundException. copy=false is only for files we
        // replace wholesale or add new (see the menu script below).
        val levelFile = resourceFile(LEVEL_JS)
        if (!levelFile.exists()) {
            throw PatchException(
                "Vector bot menu patch: $LEVEL_JS not found in the input APK. " +
                    "Apply this patch to the Vector 3.2.0 .apks bundle (base.apk), not a split APK."
            )
        }
        var level = levelFile.readText()
        // Trick gates must outbid bonus cubes in the planner's scoring
        // (shipped trick:18e3 < bonus:25e3 made the bot skip tricks whenever
        // a line could not earn both; verified headlessly against the game's
        // own simulation/planner on real levels).
        level = replaceOnce(
            level,
            "da={bonus:25e3,trick:18e3,gate:12e3",
            "da={bonus:25e3,trick:40e3,gate:12e3",
            "planner trick weight"
        )
        level = replaceOnce(
            level,
            "tries:14,depth:22,commit:5})",
            "tries:14,depth:22,commit:5,...((globalThis.__vectorBotOptions&&globalThis.__vectorBotOptions())||{})})",
            "live bot options"
        )
        level = replaceOnce(
            level,
            "}),Gu.reset(),oo=!1,",
            "}),globalThis.__vectorBotHud&&globalThis.__vectorBotHud(Ju,Ce,Jt,Ie),Gu.reset(),oo=!1,",
            "bot HUD registration"
        )
        levelFile.writeText(level)

        // 3a. Add the menu script bundled with this patch. This file does not
        // exist in the APK, so copy=false (add without decoding) is correct here.
        val menuJs = object {}.javaClass.classLoader
            ?.getResourceAsStream(MENU_JS_RESOURCE)
            ?.bufferedReader()
            ?.use { it.readText() }
            ?: throw PatchException(
                "Vector bot menu patch: bundled $MENU_JS_RESOURCE not found in the patches file. " +
                    "The patches file is broken; please report it."
            )
        resourceFile(MENU_JS_PATH, false).writeText(menuJs)

        // 3b. Load it before level.js (a deferred module, so a classic script
        // placed earlier in the page still runs first).
        val indexFile = resourceFile(INDEX_HTML)
        if (!indexFile.exists()) {
            throw PatchException(
                "Vector bot menu patch: $INDEX_HTML not found in the input APK. " +
                    "Apply this patch to the Vector 3.2.0 .apks bundle (base.apk), not a split APK."
            )
        }
        val index = indexFile.readText().let {
            replaceOnce(
                it,
                "<script type=\"module\" src=\"level.js\"></script>",
                "<script src=\"vector-bot-menu.js\"></script>\n    " +
                    "<script type=\"module\" src=\"level.js\"></script>",
                "index.html level.js script tag"
            )
        }
        indexFile.writeText(index)
    }
}
