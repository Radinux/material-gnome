#!/usr/bin/env bash
# Preview of the GTK4 theme without touching the desktop: compiles the matugen template with the
# current wallpaper, then renders a widget gallery in a headless mutter, started in its own D-Bus
# session so that nothing is shared with the running GNOME session.
# Produces {widgets,dialog,panes,plain}-{light,dark}.png (PREVIEW_GTK4_SCENES: only these scenes).
# Usage: tools/preview-gtk4.sh [output folder]   (default: $XDG_RUNTIME_DIR/preview-gtk4)
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$(realpath -m "${1:-${XDG_RUNTIME_DIR:-/tmp}/preview-gtk4}")"

if [[ -z "${PREVIEW_PRIVATE_SESSION:-}" ]]; then
    WALL="$HOME/.cache/material-you/wallpaper.png"
    [[ -f "$WALL" ]] || { echo "Run material-you-gnome first (no $WALL)" >&2; exit 1; }
    mkdir -p "$OUT/config/gtk-4.0"
    cat > "$OUT/matugen.toml" <<EOF
[config]
[templates.gtk4]
input_path = '$REPO/matugen/templates/gtk.css'
output_path = '$OUT/config/gtk-4.0/gtk.css'
EOF
    matugen -q -c "$OUT/matugen.toml" image "$WALL" -m dark --source-color-index 0 </dev/null
    # Scene "plain": the GTK4 part of the Material-You-GTK3 theme, as post.py writes it
    for scheme in light dark; do
        base=adw-gtk3; [[ $scheme == dark ]] && base=adw-gtk3-dark
        theme="$OUT/data/themes/Preview-$scheme/gtk-4.0"
        rm -rf "$theme"; mkdir -p "$theme"
        [[ -d /usr/share/themes/$base/gtk-4.0 ]] || continue
        cp -r "/usr/share/themes/$base/gtk-4.0" "$theme/base"
        printf "[config]\n[templates.gtk3]\ninput_path = '%s'\noutput_path = '%s'\n" \
            "$REPO/matugen/templates/gtk3.css" "$OUT/gtk3-$scheme.css" > "$OUT/matugen-gtk3.toml"
        matugen -q -c "$OUT/matugen-gtk3.toml" image "$WALL" -m "$scheme" --source-color-index 0 </dev/null
        for name in gtk.css gtk-dark.css; do
            { echo "@import url(\"base/$name\");"; cat "$OUT/gtk3-$scheme.css"
              sed -n '/^named = """/,/^"""/p' "$REPO/lib/post.py" | sed '1d;$d'; } > "$theme/$name"
        done
    done
    # The rest runs in a private D-Bus session (the bus and its services stop with it)
    PREVIEW_PRIVATE_SESSION=1 dbus-run-session -- "$0" "$OUT" 2>"$OUT/session.log" | grep -v '^GNOME_KEYRING'
    exit "${PIPESTATUS[0]}"
fi

SOCK="mg-preview-$$"
mutter --headless --no-x11 --wayland-display="$SOCK" --virtual-monitor 1280x1000 >"$OUT/mutter.log" 2>&1 &
MUTTER=$!
trap 'kill $MUTTER 2>/dev/null' EXIT
for _ in $(seq 50); do
    [[ -S "$XDG_RUNTIME_DIR/$SOCK" ]] && break
    sleep 0.1
done
[[ -S "$XDG_RUNTIME_DIR/$SOCK" ]] || { echo "mutter did not start (see $OUT/mutter.log)"; exit 1; }  # stderr goes to session.log

status=0
for scene in ${PREVIEW_GTK4_SCENES:-widgets dialog panes plain}; do
    # plain: an app without libadwaita (GTK's built-in theme), title bar included
    script=gtk4-gallery.py; [[ $scene == plain ]] && script=gtk4-plain.py
    for scheme in light dark; do
        name="$scene-$scheme"
        theme_env=(); [[ $scene == plain ]] && theme_env=(XDG_DATA_HOME="$OUT/data" GTK_THEME="Preview-$scheme")
        if env "${theme_env[@]}" WAYLAND_DISPLAY="$SOCK" GDK_BACKEND=wayland GDK_DEBUG=no-portals XDG_CONFIG_HOME="$OUT/config" \
            python3 -I "$REPO/tools/$script" "$scheme" "$OUT/$name.png" "$scene" 2>"$OUT/$name.log"; then
            echo "$OUT/$name.png"
        else
            echo "$name failed:" && cat "$OUT/$name.log"
            status=1
        fi
        # CSS warnings (unknown property, invalid selector…)
        grep -i "theme parsing\|gtk.css" "$OUT/$name.log" | sort -u || true
    done
done
exit $status
