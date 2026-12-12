#!/usr/bin/env bash
# Aperçu du thème GNOME Shell et de Material GNOME (barre, dock, aperçus de fenêtres) sans
# toucher à la session : GNOME Shell sans écran, bus D-Bus privé, réglages dans un fichier
# temporaire (GSETTINGS_BACKEND=keyfile). Captures dans le dossier donné ou
# $XDG_RUNTIME_DIR/apercu-shell (APERCU_SHELL_BLUR=1 : avec Blur my Shell, APERCU_SHELL_LAMP=1 : avec magic lamp) : bureau.png, apercus.png, nom.png, grille.png, glisser.png,
# apres-glisser.png, et les résultats des tests de survol, du lanceur et du glisser-déposer (*.txt).
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-$XDG_RUNTIME_DIR/apercu-shell}
apps=${APERCU_SHELL_APPS:-org.gnome.Calculator.desktop org.gnome.TextEditor.desktop}
mkdir -p "$out"; rm -f "$out"/*.png "$out"/*.txt "$out/fini"
glib-compile-schemas "$repo/extension/material-gnome@radinux.local/schemas"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

mkdir -p "$tmp/config/glib-2.0/settings" "$tmp/data/gnome-shell/extensions"
ln -s "$repo/extension/material-gnome@radinux.local" "$tmp/data/gnome-shell/extensions/"
ln -s "$repo/tools/test-shell@local" "$tmp/data/gnome-shell/extensions/"
ln -s "$HOME/.local/share/icons" "$tmp/data/icons"
ln -s "$HOME/.local/share/applications" "$tmp/data/applications"
cat > "$tmp/config/glib-2.0/settings/keyfile" <<KEYS
[org/gnome/shell]
enabled-extensions=['material-gnome@radinux.local', 'test-shell@local']
favorite-apps=$(gsettings get org.gnome.shell favorite-apps)
welcome-dialog-last-shown-version='999'

[org/gnome/desktop/interface]
icon-theme=$(gsettings get org.gnome.desktop.interface icon-theme)
gtk-theme=$(gsettings get org.gnome.desktop.interface gtk-theme)
color-scheme=$(gsettings get org.gnome.desktop.interface color-scheme)
accent-color=$(gsettings get org.gnome.desktop.interface accent-color)
enable-animations=false

[org/gnome/desktop/background]
picture-uri-dark=$(gsettings get org.gnome.desktop.background picture-uri-dark)
picture-uri=$(gsettings get org.gnome.desktop.background picture-uri)
KEYS
# APERCU_SHELL_BLUR=1 : Blur my Shell aussi, avec ses réglages de la session
bms="$HOME/.local/share/gnome-shell/extensions/blur-my-shell@aunetx"
if [[ ${APERCU_SHELL_BLUR:-} == 1 && -d $bms ]]; then
  ln -s "$bms" "$tmp/data/gnome-shell/extensions/"
  sed -i "s/'test-shell@local'\]/'test-shell@local', 'blur-my-shell@aunetx']/" "$tmp/config/glib-2.0/settings/keyfile"
  dconf dump /org/gnome/shell/extensions/blur-my-shell/ |
    sed -E 's|^\[/\]$|[org/gnome/shell/extensions/blur-my-shell]|; s|^\[([^/].*)\]$|[org/gnome/shell/extensions/blur-my-shell/\1]|' \
    >> "$tmp/config/glib-2.0/settings/keyfile"
fi
# APERCU_SHELL_LAMP=1 : Compiz alike magic lamp aussi (arrivée de la réduction dans l'icône du dock)
lamp="$HOME/.local/share/gnome-shell/extensions/compiz-alike-magic-lamp-effect@hermes83.github.com"
if [[ ${APERCU_SHELL_LAMP:-} == 1 && -d $lamp ]]; then
  ln -s "$lamp" "$tmp/data/gnome-shell/extensions/"
  sed -i "s/'test-shell@local'\]/'test-shell@local', 'compiz-alike-magic-lamp-effect@hermes83.github.com']/" "$tmp/config/glib-2.0/settings/keyfile"
fi

export GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME="$tmp/config" XDG_DATA_HOME="$tmp/data" \
       APERCU_SHELL_OUT="$out" APERCU_SHELL_APPS="$apps"
unset WAYLAND_DISPLAY DISPLAY
dbus-run-session -- bash -c '
  gnome-shell --headless --no-x11 --wayland-display=apercu-shell-$$ --virtual-monitor 1600x900 >"'"$out"'/journal.txt" 2>&1 &
  pid=$!
  for _ in $(seq 200); do [[ -e "'"$out"'/fini" ]] && break; kill -0 $pid 2>/dev/null || break; sleep 1; done
  kill $pid 2>/dev/null; wait $pid 2>/dev/null || true'
ls "$out"
grep -i "material\|test-shell\|JS ERROR\|error" "$out/journal.txt" | grep -v "^$" | head -20 || true
