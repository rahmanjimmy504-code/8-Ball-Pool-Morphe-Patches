package app.bitlifemenu.patches.shared

import app.morphe.patcher.patch.ApkFileType
import app.morphe.patcher.patch.AppTarget
import app.morphe.patcher.patch.Compatibility

object Constants {
    val COMPATIBILITY_BITLIFE = Compatibility(
        name = "BitLife - Life Simulator",
        packageName = "com.candywriter.bitlife",
        apkFileType = ApkFileType.APKS,
        // Compatibility requires 0xRRGGBB format: the alpha byte must be 0x00
        // (an 0xFF-prefixed value fails init with "must be 0xRRGGBB format").
        appIconColor = 0x7C3AED,
        targets = listOf(
            // No version is pinned yet: the patch anchors are still being
            // derived from the app files. Pin the verified version here once
            // the APK analysis lands (see bitlife/README.md).
            AppTarget(
                version = null,
                isExperimental = true
            )
        )
    )
}
