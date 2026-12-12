#!/usr/bin/env bash
# Aperçu du thème GTK4 sans toucher au bureau : compile le modèle matugen avec le fond d'écran
# actuel, puis rend une galerie de widgets dans un mutter sans écran (--headless), lancé dans
# sa propre session D-Bus pour ne rien partager avec la session GNOME en cours.
# Produit widgets-{light,dark}.png et dialogue-{light,dark}.png.
# Usage : tools/apercu-gtk4.sh [dossier de sortie]   (par défaut : $XDG_RUNTIME_DIR/apercu-gtk4)
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$(realpath -m "${1:-${XDG_RUNTIME_DIR:-/tmp}/apercu-gtk4}")"

if [[ -z "${APERCU_SESSION_PRIVEE:-}" ]]; then
    WALL="$HOME/.cache/material-you/wallpaper.png"
    [[ -f "$WALL" ]] || { echo "Lance d'abord material-you-gnome (pas de $WALL)" >&2; exit 1; }
    mkdir -p "$OUT/config/gtk-4.0"
    cat > "$OUT/matugen.toml" <<EOF
[config]
[templates.gtk4]
input_path = '$REPO/matugen/templates/gtk.css'
output_path = '$OUT/config/gtk-4.0/gtk.css'
EOF
    matugen -q -c "$OUT/matugen.toml" image "$WALL" -m dark --source-color-index 0 </dev/null
    # La suite tourne dans une session D-Bus privée (le bus et ses services s'arrêtent avec elle)
    APERCU_SESSION_PRIVEE=1 dbus-run-session -- "$0" "$OUT" 2>"$OUT/session.log" | grep -v '^GNOME_KEYRING'
    exit "${PIPESTATUS[0]}"
fi

SOCK="mg-apercu-$$"
mutter --headless --no-x11 --wayland-display="$SOCK" --virtual-monitor 1280x1000 >"$OUT/mutter.log" 2>&1 &
MUTTER=$!
trap 'kill $MUTTER 2>/dev/null' EXIT
for _ in $(seq 50); do
    [[ -S "$XDG_RUNTIME_DIR/$SOCK" ]] && break
    sleep 0.1
done
[[ -S "$XDG_RUNTIME_DIR/$SOCK" ]] || { echo "mutter n'a pas démarré (voir $OUT/mutter.log)"; exit 1; }  # stderr part dans session.log

status=0
for scene in widgets dialogue; do
    for scheme in light dark; do
        name="$scene-$scheme"
        if WAYLAND_DISPLAY="$SOCK" GDK_BACKEND=wayland GDK_DEBUG=no-portals XDG_CONFIG_HOME="$OUT/config" \
            python3 -I "$REPO/tools/galerie-gtk4.py" "$scheme" "$OUT/$name.png" "$scene" 2>"$OUT/$name.log"; then
            echo "$OUT/$name.png"
        else
            echo "échec de $name :" && cat "$OUT/$name.log"
            status=1
        fi
        # Avertissements CSS (propriété inconnue, sélecteur invalide…)
        grep -i "theme parsing\|gtk.css" "$OUT/$name.log" | sort -u || true
    done
done
exit $status
