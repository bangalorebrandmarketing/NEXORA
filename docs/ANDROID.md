# NEXORA Android app (direct-install APK)

The APK is a Trusted Web Activity: it opens https://nexora-cca7.netlify.app full-screen through Chrome.
It stores no data and no secrets. Sign-in, permissions and every feature come from the website,
so a website deploy updates the app for everyone. A new APK is needed only when the app id, icon,
name or **web address** changes (for example a move to a custom domain).

- App id: `in.bangalorebrandmarketing.nexora`
- Site link: `public/.well-known/assetlinks.json` holds the release certificate's SHA-256 fingerprint.
  Without it (or while the site is behind Netlify visitor password protection) Android shows a
  small browser bar at the top. Everything still works.
- Signing key: BBM's release keystore, kept outside the repository. Every update must be signed with
  the same key or phones refuse to install it over the old version.

## Build

Needs JDK 17+ and an Android SDK with platform 36 and build-tools 36.0.0.

```bash
cd android
echo "sdk.dir=/path/to/android-sdk" > local.properties
NEXORA_KEYSTORE=/secure/path/nexora-release.jks NEXORA_KEYSTORE_PASSWORD=... ./gradlew assembleRelease
# output: app/build/outputs/apk/release/app-release.apk
```

For each new release raise `versionCode` (and `versionName`) in `android/app/build.gradle`.

## Install on a phone

1. Send the APK file (WhatsApp, Drive, email).
2. Open it on the phone. Android asks to allow installs from that app (Files, Chrome or WhatsApp): allow once.
3. Install, open NEXORA, sign in. Chrome must be installed and up to date.
