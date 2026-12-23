package app.vectorbotmenu.patches.shared

import app.morphe.patcher.patch.ApkFileType
import app.morphe.patcher.patch.AppTarget
import app.morphe.patcher.patch.Compatibility

object Constants {
    val COMPATIBILITY_VECTOR = Compatibility(
        name = "Vector Free",
        packageName = "com.nekki.vector",
        apkFileType = ApkFileType.APKS,
        // 0xFF0B3D54 overflows Int (Kotlin would infer Long); toInt() keeps the ARGB value.
        appIconColor = 0xFF0B3D54.toInt(),
        targets = listOf(
            // Version the patch anchors were verified against.
            AppTarget(
                version = "3.2.0"
            ),
            // Other versions may work if the anchors still match, but are untested:
            // the patch fails loudly instead of corrupting the game if they do not.
            AppTarget(
                version = null,
                isExperimental = true
            )
        )
    )
}
