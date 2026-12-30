/**
 * Central config for the public download page (`/download`).
 *
 * Android installers live on Cloudflare R2 and desktop installers on GitHub
 * Releases. Keep binaries out of public/downloads/ because the deployment
 * excludes large installers.
 *
 * A build with no hosted asset is `available: false` with a null `href`: the
 * card renders as "Coming soon" instead of a button to a 404.
 */

export const DESKTOP_VERSION = "0.1.0";

export interface DesktopDownload {
  os: "macos" | "windows";
  label: string;
  /** e.g. "Apple Silicon", "Windows 10/11" */
  requirement: string;
  /** A permanent GitHub Release asset URL, or null while unhosted. */
  href: string | null;
  /** A hosted build renders a live button; an unhosted one renders Coming soon. */
  available: boolean;
  /** Human-readable file size. Only meaningful for a hosted build. */
  size?: string;
  /** File extension shown on the card, e.g. ".dmg" */
  ext: string;
}

/**
 * To publish a desktop build, upload the installer to a Release and point
 * `href` at the asset, then flip `available` to true:
 *
 *   gh release create pos-desktop-v0.1.0 \
 *     "webnegosyo-desktop/release/WebNegosyo POS-0.1.0-arm64.dmg#WebNegosyo-POS-0.1.0-arm64.dmg" \
 *     --repo codemedavid/webnegosyo-whitelabel --target main \
 *     --title "WebNegosyo POS 0.1.0"
 *
 * macOS asset URL once uploaded:
 * https://github.com/codemedavid/webnegosyo-whitelabel/releases/download/pos-desktop-v0.1.0/WebNegosyo-POS-0.1.0-arm64.dmg
 */
export const desktopDownloads: DesktopDownload[] = [
  {
    os: "macos",
    label: "macOS",
    requirement: "Apple Silicon (M1 or newer)",
    href: null,
    available: false,
    ext: ".dmg",
  },
  {
    // The 0.1.0 installer was built once and no longer exists anywhere — only
    // its `.blockmap` survives in `webnegosyo-desktop/release/`. Rebuild it
    // before this can be offered again.
    os: "windows",
    label: "Windows",
    requirement: "Windows 10 & 11 (64-bit)",
    href: null,
    available: false,
    ext: ".exe",
  },
];

export interface MobileDownload {
  platform: "ios" | "android";
  label: string;
  /** Source of the build — a storefront name, or "Direct download" for a raw APK. */
  store: string;
  /** A storefront listing links out; an APK downloads a file the user must sideload. */
  kind: "store" | "apk";
  href: string | null;
  available: boolean;
  /** Shown for `kind: "apk"` only — a store listing surfaces its own version. */
  version?: string;
  size?: string;
}

/**
 * Upload each signed production-apk build to its own immutable R2 key.
 * Verify the public download against the signed file before updating this
 * card and the Android release policy. Onboarding emails reuse this URL.
 */
export const mobileDownloads: MobileDownload[] = [
  {
    platform: "ios",
    label: "WebNegosyo for iPhone & iPad",
    store: "App Store",
    kind: "store",
    href: "https://apps.apple.com/ph/app/webnegosyo/id6761642956",
    available: true,
  },
  {
    platform: "android",
    label: "WebNegosyo for Android",
    store: "Direct download",
    kind: "apk",
    href: "https://media.webnegosyo.com/downloads/merchant/SmartMenu-1.0.25-build60.apk",
    available: true,
    version: "1.0.25",
    size: "125 MB",
  },
];
