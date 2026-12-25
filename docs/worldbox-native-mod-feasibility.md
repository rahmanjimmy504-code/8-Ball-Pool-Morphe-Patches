# WorldBox 0.51.4 native mod — feasibility & hook plan

Diagnosis following the Morphe bundle (`WorldBox-Morphe-Patches` v0.1.0)
device test, which showed the in-game popup:

> "Thanks for testing! Thank you for testing WorldBox! To unlock the full
> game: delete this APK & download WorldBox from Google Play!"

(footer `android 0.51.4-725@593f (21)`). The untouched Play Store install
does not show it; any re-signed/patched copy does.

## What the popup is

WorldBox ships an anti-sideload / anti-crack **test-build gate**: if the
build wasn't installed by Google Play, it shows the popup and (per its own
text) keeps the "full game" locked. Evidence gathered from the verified
0.51.4 APKM (SHA-256 `62db0491…b1bec2373`):

- No Java-side check exists to hook with Morphe: the game's own Java
  classes are only `BuildConfig`/`R`; `UnityPlayerActivity` has no
  installer wrapper; the popup text appears nowhere in dex or in
  `libil2cpp.so` (it's localized C#).
- `libil2cpp.so` has zero hits for `getInstallerPackageName`,
  `com.android.vending`, `GET_SIGNATURES`.
- `libunity.so` has exactly 1 hit for `getInstallerPackageName` — Unity's
  native `ApplicationInfo` implementation does the JNI call internally.
- The metadata heap contains Unity's internal binding strings
  `Application_Bindings::GetApplicationInfo().GetInstallerName`
  (alongside `GetInstallMode`, `GetSandboxType`, …). So the C# game code
  almost certainly calls **`UnityEngine.Application.installerName`**
  (public API, `get_installerName`) and compares against
  `com.android.vending`.

Conclusion: the gate is native C# over a Unity API. Morphe (Java/smali)
cannot bypass it — which is why this separate native repo exists.

## Premium surface (confirmed from metadata heap)

- Readable C# types: `PremiumWindow`, `PremiumElementsChecker`
  (toggles premium-only UI/powers), `PremiumUnlockAnimation`,
  `WindowPremiumRestoreHelper`, `TopPremiumButtonMover`, `ButtonPremium`.
- `GameManager|PurchaseListener` — nested IAP listener (the
  `ProcessPurchase` path).
- **Unity IAP receipt validation is present**: `GooglePlayTangle`
  (`UnityEngine.Purchasing.Security`, generated
  `Assets/Scripts/UnityPurchasing/generated/GooglePlayTangle.cs`) plus the
  usual `k_PKCS7Key`/`k_ReceiptBytesKey` strings. No `CrossPlatformValidator`
  class string, so whether the tangle check is actually wired into
  `PurchaseListener` is a dump question — but the Morphe billing-fake
  route was always a coin flip against this. A native entitlement hook
  doesn't care: it forces the *result* of the check, not the receipt.
- Exact premium SKU id(s): not in plaintext (defined in C#
  `ConfigurationBuilder`). A dump names them. `no_ads` exists as a bare
  string (≥3 hits); `premium` exists as a localization/product candidate.
- No `IsPremium`/`get_Premium`/`isPremium` strings. The entitlement is
  likely a field or a differently-named method on/near
  `PremiumElementsChecker` or `PurchaseListener`, possibly backed by a
  `PlayerPrefs` key (`premium` is a live localization string; save keys
  not yet identified). **This is milestone 1's job**: dump → grep
  `PremiumElementsChecker` / `PurchaseListener` → confirm signatures.

## Metadata header anomaly (dump risk)

`global-metadata.dat` (12,878,248 B) does **not** start with the standard
IL2CPP magic (`AF 1B B1 FA`, version field following). First bytes:
`74 3F B9 86 38 49 EA D6 …`. The string heap (105,120 unique strings) is
readable plaintext, so the file is header-protected/obfuscated rather
than fully encrypted. Il2CppDumper may refuse it. Mitigations, in order:

1. Try stock Il2CppDumper v6.7.46 in CI (it has header-tolerance fixes
   across versions; cheap to test).
2. If refused: strings-heap dump (`tools/strings-dump.py`) still yields
   class/field/method name candidates, and the runtime-resolution route
   (below) needs no dump at all for the spike and premium hooks.
3. Runtime-resolved hooks (WBoxLoader pattern — a loader already exists
   for this game) sidestep RVAs entirely: resolve the IL2CPP API from
   `libil2cpp.so` exports at runtime, find classes by name+namespace,
   hook methods by name. Version drift then only breaks name lookups,
   which fail loudly in logcat instead of crashing on a wrong RVA.

## Hook plan

### Spike (one hook): installer spoof

`UnityEngine.Application::get_installerName` → return
`"com.android.vending"` (a `System.String` created via
`il2cpp_string_new`). Runtime-resolved, so it works before/without a dump.
Device test answers: popup gone? game fully usable? (If the gate *also*
checks signature/install-mode, the dump will show the neighboring calls
and we hook the check method itself next.)

Fallbacks if `get_installerName` alone isn't the gate:
- Hook the C# method that shows the popup (found via dump xref / strings).
- Hook JNI `PackageManager.getInstallerPackageName` from the mod
  (Dobby on the JNIEnv function table path is messy; prefer C# level).

### Premium (after spike)

Force the entitlement result true at its source — exact target from the
dump (candidates: a bool getter/field behind `PremiumElementsChecker`,
or the flag `PurchaseListener` sets on successful purchase). Hooking the
*checker* beats hooking IAP callbacks: receipt validation, tangle,
restore flow all become irrelevant.

### Ads

Expected to follow the premium flag. If not, hook the ad-show entry
points natively, or reuse the Morphe bundle's (verified) SDK
load/show neutering as a smali-only patch on the same sideload APK.

## Packaging (CI)

1. NDK-build `libworldboxnative.so` (arm64-v8a; armeabi-v7a optional —
   the split for the other arch must not contain a mismatched lib).
2. apktool-decompile `base.apk`; insert
   `System.loadLibrary("worldboxnative")` into `UnityPlayerActivity`
   startup; rebuild.
3. Add the `.so` to the arm64 split APK (`lib/arm64-v8a/`), zipalign +
   sign **both** APKs with the same (throwaway CI) key.
4. Publish as a `.apks` bundle release for sideload installers
   (SAI / APKMirror Installer / `adb install-multiple`).

Re-signing replaces the Play install — uninstall first, keep
`Android/data/com.mkarpenko.worldbox/` untouched to preserve saves.
No `libpglarmor`/APMInsight-style tamper libs were seen in the arm64
split, but re-sign tolerance is only proven on device.

## Sandbox limits (why CI does everything)

No .NET (Il2CppDumper), JDK (apktool/apksigner), or NDK locally, and
outbound network in the sandbox is GitHub/npm/PyPI only. Every step
above runs in GitHub Actions; the sandbox only authors the scaffold.
## Update (2026-12-25): CI dump result — dumper refused, recon pivoted

Milestone 1 ran on GitHub Actions (run `51795798767`): hash-verified
extraction passed (APKM/base/split/libil2cpp/metadata all matched), the
strings artifact matches the local heap scan exactly (46,895 strings),
but **Il2CppDumper produced no `dump.cs`** — the dump artifact uploaded
empty. The non-standard metadata header defeats the stock dumper, as
suspected. Consequences:

1. The dump workflow now also tries **header-repair variants** (standard
   magic `AF 1B B1 FA` + metadata versions 24/25/27/29/31 patched into a
   copy) before falling back to strings. Cheap; may still yield a dump.
2. Regardless, the spike mod (**v2**) now does **runtime recon**: it
   enumerates every `Premium*` / `Purchase*` class (plus
   `UnityEngine.Application`) via the IL2CPP API — fields with type
   names, methods with parameter types/counts — and writes
   `WorldBoxNative.log` to external storage. That log is the signature
   source for the premium hook; no dump required, and it works even if
   every header variant fails.
3. Retrieval needs one user toggle: "All files access" for the spike
   build (the workflow adds `MANAGE_EXTERNAL_STORAGE` to the manifest).
   Own-external-files-dir path is tried first and needs no toggle.
