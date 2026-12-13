#!/usr/bin/env bash
# Preview of browser/material-gnome.css in Firefox or Zen without touching the session or your profiles:
# headless mutter, private D-Bus, settings in a temporary file, throwaway profile, browser driven through
# Marionette (tools/marionette.py). The GTK3 themes are built with matugen from the current wallpaper.
# Starts in the light style, takes light.png, switches the GTK3 theme to dark the way the service does,
# then takes live-dark.png and checks that the colors followed without a restart (live.txt).
# PREVIEW_BROWSER_FROM=dark: the other way round (dark.png, live-light.png).
# PREVIEW_BROWSER_PREFS=FILE: user_pref lines added to the profile (to try a profile's own settings).
# PREVIEW_BROWSER_JS=FILE: chrome script run after the switch, its result in extra.txt, then extra.png.
# Usage: tools/preview-browser.sh [firefox|zen] [output folder]   (default: $XDG_RUNTIME_DIR/preview-browser)
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
browser=${1:-firefox}
out=$(realpath -m "${2:-${XDG_RUNTIME_DIR:-/tmp}/preview-browser}")
from=${PREVIEW_BROWSER_FROM:-light}
case $from in light) to=dark ;; dark) to=light ;; *) echo "PREVIEW_BROWSER_FROM: light or dark" >&2; exit 2 ;; esac
case $browser in
  firefox) bin=firefox; url=about:robots ;;
  zen) bin=zen-browser; url= ;;  # a URL on the command line opens a "Little Zen" window
  *) echo "firefox or zen" >&2; exit 2 ;;
esac

if [[ -z "${PREVIEW_PRIVATE_SESSION:-}" ]]; then
  wall="$HOME/.cache/material-you/wallpaper.png"
  [[ -f "$wall" ]] || { echo "Run material-you-gnome first (no $wall)" >&2; exit 1; }
  mkdir -p "$out"; rm -f "$out"/*.png "$out"/*.txt
  tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
  # GTK3 themes, light and dark, as post.py writes them
  for mode in light dark; do
    printf "[config]\n[templates.gtk3]\ninput_path = '%s'\noutput_path = '%s'\n" \
      "$repo/matugen/templates/gtk3.css" "$tmp/gtk3-$mode.css" > "$tmp/matugen-$mode.toml"
    matugen -q -c "$tmp/matugen-$mode.toml" image "$wall" -m "$mode" --source-color-index 0 </dev/null
    base=adw-gtk3; [[ $mode == dark ]] && base=adw-gtk3-dark
    theme="$tmp/data/themes/Preview-$mode/gtk-3.0"
    mkdir -p "$theme"; cp -r "/usr/share/themes/$base/gtk-3.0" "$theme/base"
    { echo '@import url("base/gtk.css");'; cat "$tmp/gtk3-$mode.css"; } > "$theme/gtk.css"
  done
  mkdir -p "$tmp/config/glib-2.0/settings" "$tmp/Preview profile (release)/chrome"
  printf "[org/gnome/desktop/interface]\ngtk-theme='Preview-%s'\ncolor-scheme='prefer-%s'\n" "$from" "$from" \
    > "$tmp/config/glib-2.0/settings/keyfile"
  ln -s "$repo/browser/material-gnome.css" "$tmp/Preview profile (release)/chrome/"
  # The stripes of a remotely driven browser would hide the address bar
  printf '@import "material-gnome.css";\n#urlbar-background, .urlbar-background { background-image: none !important; }\n' \
    > "$tmp/Preview profile (release)/chrome/userChrome.css"
  cat > "$tmp/Preview profile (release)/user.js" <<'PREFS'
user_pref("marionette.port", 2931);
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("browser.aboutwelcome.enabled", false);
user_pref("datareporting.policy.dataSubmissionEnabled", false);
user_pref("zen.welcome-screen.seen", true);
PREFS
  [[ -n "${PREVIEW_BROWSER_PREFS:-}" ]] && cat "$PREVIEW_BROWSER_PREFS" >> "$tmp/Preview profile (release)/user.js"
  # Everything below (portals included) reads the temporary settings and themes
  XDG_CONFIG_HOME="$tmp/config" XDG_DATA_HOME="$tmp/data" GSETTINGS_BACKEND=keyfile PREVIEW_PRIVATE_SESSION=1 \
    PREVIEW_TMP="$tmp" dbus-run-session -- "$0" "$browser" "$out" 2>"$out/session.log" | grep -v '^GNOME_KEYRING' || true
  cat "$out/live.txt" 2>/dev/null
  ls "$out"/*.png
  exit 0
fi

tmp=$PREVIEW_TMP
sock="mg-browser-$$"
mutter --headless --no-x11 --wayland-display="$sock" --virtual-monitor 1280x800 >"$out/mutter.log" 2>&1 &
mutter=$!
trap 'kill $mutter 2>/dev/null' EXIT
for _ in $(seq 50); do [[ -S "$XDG_RUNTIME_DIR/$sock" ]] && break; sleep 0.1; done
WAYLAND_DISPLAY=$sock MOZ_ENABLE_WAYLAND=1 MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 \
  "$bin" -profile "$tmp/Preview profile (release)" --no-remote --marionette ${url:+"$url"} >"$out/browser.log" 2>&1 &
br=$!
trap 'kill $br $mutter 2>/dev/null' EXIT  # also when Marionette fails
cat > "$tmp/tabs.js" <<'JS'
const p = Services.scriptSecurityManager.getSystemPrincipal();
const tabs = ["about:license", "about:mozilla"].map(u => gBrowser.addTab(u, {triggeringPrincipal: p}));
gBrowser.selectedTab = tabs[0];  // a page that follows the light/dark style
return "";
JS
cat > "$tmp/colors.js" <<'JS'
const e = document.createElement("div"); document.documentElement.appendChild(e);
e.style.color = "var(--mg-primary)"; const primary = getComputedStyle(e).color;
e.style.color = "var(--mg-surface)"; const surface = getComputedStyle(e).color;
e.remove();
return `primary ${primary}, surface ${surface}, system dark ${matchMedia("(-moz-system-dark-theme)").matches}`;
JS
python3 -I "$(dirname "$0")/marionette.py" 2931 jsf="$tmp/tabs.js" sleep=2 shot="$out/$from.png" \
  jsf="$tmp/colors.js" \
  "sh=gsettings set org.gnome.desktop.interface color-scheme prefer-$to; gsettings set org.gnome.desktop.interface gtk-theme Preview-$to" \
  sleep=2 shot="$out/live-$to.png" jsf="$tmp/colors.js" ${PREVIEW_BROWSER_JS:+jsf="$PREVIEW_BROWSER_JS"} \
  ${PREVIEW_BROWSER_JS:+sleep=1.5} ${PREVIEW_BROWSER_JS:+shot="$out/extra.png"} > "$out/colors.txt"
sed -n '3,$p' "$out/colors.txt" > "$out/extra.txt"
{
  echo "$from:      $(sed -n 1p "$out/colors.txt")"
  echo "live $to: $(sed -n 2p "$out/colors.txt")"
  if grep -q "system dark $([[ $from == dark ]] && echo true || echo false)" <(sed -n 1p "$out/colors.txt") &&
     grep -q "system dark $([[ $to == dark ]] && echo true || echo false)" <(sed -n 2p "$out/colors.txt") &&
     [[ "$(sed -n 1p "$out/colors.txt" | cut -d, -f1)" != "$(sed -n 2p "$out/colors.txt" | cut -d, -f1)" ]]; then
    echo "colors followed the GTK3 theme without a restart: true"
  else
    echo "colors followed the GTK3 theme without a restart: false"
  fi
} > "$out/live.txt"
kill $br 2>/dev/null || true
wait $br 2>/dev/null || true
