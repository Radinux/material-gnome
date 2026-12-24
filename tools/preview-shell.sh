#!/usr/bin/env bash
# Preview of the GNOME Shell theme and of Material GNOME (top bar, dock, previews, menus…) without
# touching the session: headless GNOME Shell, private D-Bus, settings in a temporary file
# (GSETTINGS_BACKEND=keyfile). Screenshots (*.png) and check results (*.txt, one ": true" per passed
# check) go to the given folder or $XDG_RUNTIME_DIR/preview-shell.
# PREVIEW_SHELL_BLUR=1: with Blur my Shell; PREVIEW_SHELL_LAMP=1: with Compiz alike magic lamp;
# PREVIEW_SHELL_SCHEME=dark|light: force the style (default: the session's).
# PREVIEW_SHELL_ALL=1: with every extension enabled in the session, and their settings.
# PREVIEW_SHELL_ONLY=tiling: only the tiling checks (tiling.txt, autotile.txt); =media: media.txt; =weather: weather.txt; =panel: the islands and the full bar frame by frame while it unfolds and folds back (panel.txt); =dock: dockfit.txt; =notifications: notifications.txt; =m3: quick settings, a dialog and the clock menu, shot (m3.txt); =drag: a window dragged floating and maximized, shot halfway (drag-compare.txt).
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-$XDG_RUNTIME_DIR/preview-shell}
apps=${PREVIEW_SHELL_APPS:-org.gnome.Calculator.desktop org.gnome.TextEditor.desktop}
mkdir -p "$out"; rm -f "$out"/*.png "$out"/*.txt "$out/done"
glib-compile-schemas "$repo/extension/material-gnome@radinux.local/schemas"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

mkdir -p "$tmp/config/glib-2.0/settings" "$tmp/data/gnome-shell/extensions"
ln -s "$repo/extension/material-gnome@radinux.local" "$tmp/data/gnome-shell/extensions/"
ln -s "$repo/tools/test-shell@local" "$tmp/data/gnome-shell/extensions/"
ln -s "$HOME/.local/share/icons" "$tmp/data/icons"
ln -s "$HOME/.local/share/applications" "$tmp/data/applications"
for d in backgrounds gnome-background-properties; do
  [[ -e "$HOME/.local/share/$d" ]] && ln -s "$HOME/.local/share/$d" "$tmp/data/$d"
done
cat > "$tmp/config/glib-2.0/settings/keyfile" <<KEYS
[org/gnome/shell]
enabled-extensions=['material-gnome@radinux.local', 'test-shell@local']
favorite-apps=$(gsettings get org.gnome.shell favorite-apps)
welcome-dialog-last-shown-version='999'

[org/gnome/desktop/interface]
icon-theme=$(gsettings get org.gnome.desktop.interface icon-theme)
gtk-theme=$(gsettings get org.gnome.desktop.interface gtk-theme)
color-scheme=$(case ${PREVIEW_SHELL_SCHEME:-} in dark) echo "'prefer-dark'" ;; light) echo "'default'" ;; *) gsettings get org.gnome.desktop.interface color-scheme ;; esac)
accent-color=$(gsettings get org.gnome.desktop.interface accent-color)
enable-animations=false

[org/gnome/desktop/background]
picture-uri-dark=$(gsettings get org.gnome.desktop.background picture-uri-dark)
picture-uri=$(gsettings get org.gnome.desktop.background picture-uri)
KEYS
# PREVIEW_SHELL_BLUR=1: Blur my Shell too, with the session's settings
bms="$HOME/.local/share/gnome-shell/extensions/blur-my-shell@aunetx"
if [[ ${PREVIEW_SHELL_BLUR:-} == 1 && -d $bms ]]; then
  ln -s "$bms" "$tmp/data/gnome-shell/extensions/"
  sed -i "s/'test-shell@local'\]/'test-shell@local', 'blur-my-shell@aunetx']/" "$tmp/config/glib-2.0/settings/keyfile"
  dconf dump /org/gnome/shell/extensions/blur-my-shell/ |
    sed -E 's|^\[/\]$|[org/gnome/shell/extensions/blur-my-shell]|; s|^\[([^/].*)\]$|[org/gnome/shell/extensions/blur-my-shell/\1]|' \
    >> "$tmp/config/glib-2.0/settings/keyfile"
fi
# PREVIEW_SHELL_LAMP=1: Compiz alike magic lamp too (minimize lands in the dock icon)
lamp="$HOME/.local/share/gnome-shell/extensions/compiz-alike-magic-lamp-effect@hermes83.github.com"
if [[ ${PREVIEW_SHELL_LAMP:-} == 1 && -d $lamp ]]; then
  ln -s "$lamp" "$tmp/data/gnome-shell/extensions/"
  sed -i "s/'test-shell@local'\]/'test-shell@local', 'compiz-alike-magic-lamp-effect@hermes83.github.com']/" "$tmp/config/glib-2.0/settings/keyfile"
fi
# PREVIEW_SHELL_EXTRA="uuid …": these user extensions too, with their settings;
# PREVIEW_SHELL_NO_MATERIAL=1: without Material GNOME (to compare)
for uuid in ${PREVIEW_SHELL_EXTRA:-}; do
  ext="$HOME/.local/share/gnome-shell/extensions/$uuid"
  [[ -d $ext ]] || continue
  ln -s "$ext" "$tmp/data/gnome-shell/extensions/"
  sed -i "s/^\(enabled-extensions=.*\)\]$/\1, '$uuid']/" "$tmp/config/glib-2.0/settings/keyfile"
  schema=$(sed -n 's/.*"settings-schema": *"\([^"]*\)".*/\1/p' "$ext/metadata.json")
  path=/org/gnome/shell/extensions/$(echo "${schema#org.gnome.shell.extensions.}" | tr . /)/
  [[ -n $schema ]] && dconf dump "$path" |
    sed -E "s|^\[/\]\$|[${path:1:-1}]|; s|^\[([^/].*)\]\$|[${path:1:-1}/\1]|" \
    >> "$tmp/config/glib-2.0/settings/keyfile"
done
if [[ ${PREVIEW_SHELL_NO_MATERIAL:-} == 1 ]]; then
  sed -i "s/'material-gnome@radinux.local', //" "$tmp/config/glib-2.0/settings/keyfile"
fi
# PREVIEW_SHELL_ALL=1: the session's extensions (user ones linked, system ones found in /usr/share)
if [[ ${PREVIEW_SHELL_ALL:-} == 1 ]]; then
  for ext in "$HOME"/.local/share/gnome-shell/extensions/*; do
    name=$(basename "$ext")
    [[ $name == material-gnome@radinux.local || -e "$tmp/data/gnome-shell/extensions/$name" ]] ||
      ln -s "$ext" "$tmp/data/gnome-shell/extensions/"
  done
  enabled=$(gsettings get org.gnome.shell enabled-extensions | sed "s/\]$/, 'test-shell@local']/")
  sed -i "s|^enabled-extensions=.*|enabled-extensions=$enabled|" "$tmp/config/glib-2.0/settings/keyfile"
  dconf dump /org/gnome/shell/extensions/ |
    sed -E 's|^\[/\]$|[org/gnome/shell/extensions]|; s|^\[([^/].*)\]$|[org/gnome/shell/extensions/\1]|' \
    >> "$tmp/config/glib-2.0/settings/keyfile"
fi

export GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME="$tmp/config" XDG_DATA_HOME="$tmp/data" \
       PREVIEW_SHELL_OUT="$out" PREVIEW_SHELL_APPS="$apps"
unset WAYLAND_DISPLAY DISPLAY
dbus-run-session -- bash -c '
  gnome-shell --headless --no-x11 --wayland-display=preview-shell-$$ --virtual-monitor 1600x900 >"'"$out"'/log.txt" 2>&1 &
  pid=$!
  for _ in $(seq 600); do [[ -e "'"$out"'/done" ]] && break; kill -0 $pid 2>/dev/null || break; sleep 1; done
  kill $pid 2>/dev/null; wait $pid 2>/dev/null || true'
ls "$out"
grep -i "material\|test-shell\|JS ERROR\|error" "$out/log.txt" | grep -v "^$" | head -20 || true
