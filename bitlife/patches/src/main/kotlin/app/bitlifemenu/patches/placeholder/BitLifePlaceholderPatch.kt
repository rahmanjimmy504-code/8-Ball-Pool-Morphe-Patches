package app.bitlifemenu.patches.placeholder

import app.bitlifemenu.patches.shared.Constants.COMPATIBILITY_BITLIFE
import app.morphe.patcher.patch.patch

/**
 * Placeholder so the BitLife bundle builds end-to-end (patch discovery,
 * patch-list generation, CI) before the real patches land. It does not
 * modify the app in any way and is disabled by default. The real patches
 * (mod menu, premium unlock, no ads) are derived from the BitLife APK
 * analysis — see bitlife/README.md.
 */
@Suppress("unused")
val bitLifePlaceholderPatch = patch(
    name = "BitLife patches — coming soon",
    description = "Placeholder while the BitLife patches are being built from the app files. " +
        "This patch does not change anything in the game.",
    default = false
) {
    compatibleWith(COMPATIBILITY_BITLIFE)

    execute {
        // Intentionally empty: scaffold placeholder only.
    }
}
