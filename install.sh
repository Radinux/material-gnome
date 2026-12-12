#!/usr/bin/env bash
# Material You for GNOME: install and uninstall.
#
#   ./install.sh                  install or update (safe to run again)
#   ./install.sh --uninstall      uninstall and restore GNOME as it was (-y: no confirmation)
#   ./install.sh --help
#
# Installed as symbolic links to this repository: editing a file of the repository directly changes
# the version in use. A file already in place and different is kept as <name>.bak-<date> (restored on
# uninstall). The GNOME settings the theme changes are recorded before the first install, so that
# uninstalling puts them back exactly.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
DATA="$HOME/.local/share/material-you-gnome"
STATE="${XDG_STATE_HOME:-$HOME/.local/state}/material-you-gnome"
# Older versions named the settings file "reglages"
[[ -f "$STATE/reglages" && ! -f "$STATE/settings" ]] && mv "$STATE/reglages" "$STATE/settings"
EXT_UUID="material-gnome@radinux.local"
SERVICE="material-you-gnome.service"

# source in the repository -> installed location
LINKS=(
    "bin/material-you-gnome|$HOME/.local/bin/material-you-gnome"
    "lib/post.py|$DATA/post.py"
    "lib/build-shell-template.py|$DATA/build-shell-template.py"
    "matugen/config.toml|$HOME/.config/matugen/config.toml"
    "matugen/templates/gtk.css|$HOME/.config/matugen/templates/gtk.css"
    "matugen/templates/gtk3.css|$HOME/.config/matugen/templates/gtk3.css"
    "matugen/templates/palette.json|$HOME/.config/matugen/templates/palette.json"
    "systemd/$SERVICE|$HOME/.config/systemd/user/$SERVICE"
    "extension/$EXT_UUID|$HOME/.local/share/gnome-shell/extensions/$EXT_UUID"
    "wallpapers|$HOME/.local/share/backgrounds/material-gnome"
)
WALLPAPERS="$HOME/.local/share/backgrounds/material-gnome"
WALLPAPER_XML="$HOME/.local/share/gnome-background-properties/material-gnome.xml"

# Generated files (themes, icons, palette, cache): removed on uninstall
GTK4_CSS="$HOME/.config/gtk-4.0/gtk.css"
GTK3_INI="$HOME/.config/gtk-3.0/settings.ini"
GENERATED=(
    "$HOME/.themes/Material-You"
    "$HOME/.local/share/themes/Material-You-GTK3-a"
    "$HOME/.local/share/themes/Material-You-GTK3-b"
    "$HOME/.config/matugen/templates/gnome-shell.css"
    "$HOME/.config/matugen/templates/gnome-shell-dark.css"
    "$HOME/.config/matugen/templates/gnome-shell-light.css"
    "$HOME/.config/matugen/templates/gnome-shell-bms.css"
    "$HOME/.local/share/org.gnome.Ptyxis/palettes/Material-You.palette"
    "$HOME/.cache/material-you"
    "$WALLPAPER_XML"
    "$DATA"
)

# Settings the theme changes (dconf paths); their previous value is recorded in $STATE
ptyxis_palette() {
    local prof
    prof=$(dconf read /org/gnome/Ptyxis/default-profile-uuid 2>/dev/null | tr -d "'")
    if [[ -n "$prof" ]]; then echo "/org/gnome/Ptyxis/Profiles/$prof/palette"; fi
}
settings_paths() {
    echo /org/gnome/desktop/interface/gtk-theme
    echo /org/gnome/desktop/interface/icon-theme
    echo /org/gnome/desktop/interface/accent-color
    echo /org/gnome/shell/extensions/user-theme/name
    echo /org/gnome/desktop/background/picture-uri
    echo /org/gnome/desktop/background/picture-uri-dark
    ptyxis_palette
}
# Default wallpaper of the theme (light/dark pair), selected on the first install
DEFAULT_WALLPAPER=glass-pill

say() { printf '  %-8s %s\n' "$1" "$2"; }
ours_gtk4_css() { head -1 "$1" 2>/dev/null | grep -q "Material You for libadwaita\|Material You pour libadwaita"; }
usage() { sed -n '2,11p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

# ------------------------------------------------------------------ install

check_deps() {
    local missing=() cmd
    for cmd in matugen magick python3 git dconf gsettings gresource glib-compile-schemas gnome-extensions systemctl; do
        command -v "$cmd" >/dev/null || missing+=("$cmd")
    done
    if (( ${#missing[@]} )); then
        echo "Missing: ${missing[*]}" >&2
        echo "(packages: matugen, imagemagick, python, git, glib2, gnome-shell)" >&2
        exit 1
    fi
    if [[ ! -d /usr/share/themes/adw-gtk3 && ! -d "$HOME/.local/share/themes/adw-gtk3" ]]; then
        say note "adw-gtk3 is not installed: GTK3 apps will keep their base theme"
    fi
}

# Values before the first install (a value that is already Material You counts as "default")
FIRST_INSTALL=false
save_state() {
    [[ -f "$STATE/settings" ]] && return
    FIRST_INSTALL=true
    mkdir -p "$STATE"
    local installed=false path value
    if [[ "$(dconf read /org/gnome/desktop/interface/gtk-theme)" == "'Material-You-"* ||
          "$(dconf read /org/gnome/desktop/interface/icon-theme)" == "'Material-You-"* ]]; then
        installed=true
    fi
    {
        echo "# Settings before installing Material You ($STAMP); empty = GNOME default value"
        while read -r path; do
            value=$(dconf read "$path")
            # Already installed before this file existed: the accent and anything Material You come from us
            if [[ "$value" == "'Material-You"* || "$value" == *"/backgrounds/material-gnome/"* ]] ||
               { $installed && [[ "$path" == */accent-color ]]; }; then
                value=""
            fi
            echo "$path=$value"
        done < <(settings_paths)
    } > "$STATE/settings"
    if [[ -f "$GTK4_CSS" ]] && ! ours_gtk4_css "$GTK4_CSS"; then
        cp "$GTK4_CSS" "$STATE/gtk4.css"
    fi
    if [[ -f "$GTK3_INI" ]] && ! grep -q "=Material-You" "$GTK3_INI"; then
        cp "$GTK3_INI" "$STATE/gtk3-settings.ini"
    fi
    say saved "previous settings in $STATE"
}

link() {
    local src="$REPO/$1" dst="$2"
    mkdir -p "$(dirname "$dst")"
    if [[ -L "$dst" && "$(readlink -f "$dst")" == "$(readlink -f "$src")" ]]; then
        say ok "$dst"
        return
    fi
    if [[ -e "$dst" || -L "$dst" ]]; then
        if diff -rq "$src" "$dst" >/dev/null 2>&1; then
            rm -rf "$dst"                      # identical copy: no need to keep it
        else
            mv "$dst" "$dst.bak-$STAMP"
            say backup "$dst.bak-$STAMP"
        fi
    fi
    ln -s "$src" "$dst"
    say link "$dst"
}

install() {
    check_deps
    echo "Installing from $REPO"
    save_state
    local pair
    for pair in "${LINKS[@]}"; do
        link "${pair%%|*}" "${pair#*|}"
    done

    # Tela-circle icons: sources pinned to a reviewed commit, tinted afterwards by post.py
    local tela_url="https://github.com/vinceliuice/Tela-circle-icon-theme.git"
    local tela_commit="ee3cf47bcb05c3d99a0860b54254d2ff3d1d2c69"
    local tela_dir="$DATA/tela-circle"
    if [[ "$(git -C "$tela_dir" rev-parse HEAD 2>/dev/null)" != "$tela_commit" ]]; then
        echo "Downloading Tela-circle ($tela_commit)…"
        rm -rf "$tela_dir"
        git init -q "$tela_dir"
        git -C "$tela_dir" fetch -q --depth 1 "$tela_url" "$tela_commit"
        git -C "$tela_dir" checkout -q FETCH_HEAD
    fi
    say ok "Tela-circle $(git -C "$tela_dir" rev-parse --short HEAD)"

    # Material GNOME wallpapers in Settings > Appearance (light/dark pairs)
    mkdir -p "$(dirname "$WALLPAPER_XML")"
    sed "s|@DIR@|$WALLPAPERS|g" "$REPO/wallpapers/material-gnome.xml.in" > "$WALLPAPER_XML"
    say ok "wallpapers ($(grep -c "<wallpaper " "$WALLPAPER_XML")) in Settings > Appearance"
    if $FIRST_INSTALL; then
        gsettings set org.gnome.desktop.background picture-uri "file://$WALLPAPERS/$DEFAULT_WALLPAPER-l.jxl"
        gsettings set org.gnome.desktop.background picture-uri-dark "file://$WALLPAPERS/$DEFAULT_WALLPAPER-d.jxl"
        say ok "default wallpaper: $DEFAULT_WALLPAPER (the previous one comes back on uninstall)"
    fi

    # Shell theme: loaded by the Material GNOME extension (no longer by User Themes)
    if [[ "$(dconf read /org/gnome/shell/extensions/user-theme/name)" == "'Material-You'" ]]; then
        dconf write /org/gnome/shell/extensions/user-theme/name "''"
    fi
    glib-compile-schemas "$REPO/extension/$EXT_UUID/schemas"
    # Translations of the extension settings (po/*.po -> locale/, next to the extension)
    if command -v msgfmt >/dev/null; then
        local po lang
        for po in "$REPO"/po/*.po; do
            lang=$(basename "$po" .po)
            mkdir -p "$REPO/extension/$EXT_UUID/locale/$lang/LC_MESSAGES"
            msgfmt -o "$REPO/extension/$EXT_UUID/locale/$lang/LC_MESSAGES/material-gnome.mo" "$po"
        done
    else
        say note "msgfmt (gettext) is missing: the extension settings stay in English"
    fi
    local was_enabled=false
    if gnome-extensions info "$EXT_UUID" 2>/dev/null | grep -q "ACTIVE"; then was_enabled=true; fi
    gnome-extensions enable "$EXT_UUID" 2>/dev/null || true

    # Service: applies the theme and follows it (wallpaper, dark style)
    systemctl --user daemon-reload
    systemctl --user enable "$SERVICE" >/dev/null 2>&1
    systemctl --user restart "$SERVICE"
    say ok "service $SERVICE restarted"

    echo "Installed."
    $was_enabled || echo "Log out and back in: GNOME Shell only loads a new extension at login."
    echo "To remove everything: $REPO/install.sh --uninstall"
}

# ------------------------------------------------------------------ uninstall

restore_settings() {
    local line path value
    if [[ -f "$STATE/settings" ]]; then
        while IFS= read -r line; do
            [[ "$line" == /* ]] || continue
            path=${line%%=*} value=${line#*=}
            if [[ -n "$value" ]]; then dconf write "$path" "$value"; else dconf reset "$path"; fi
        done < "$STATE/settings"
        say restored "settings from before the install"
    else
        # Installed before the original settings were recorded: GNOME defaults
        while read -r path; do
            if [[ "$(dconf read "$path")" == "'Material-You"* || "$path" == */accent-color ]]; then
                dconf reset "$path"
            fi
        done < <(settings_paths)
        say restored "GNOME default settings (GTK3 theme, icons, accent, Ptyxis palette)"
    fi

    # Wallpaper: if it is one of ours (removed below), back to the default wallpaper
    local key
    for key in picture-uri picture-uri-dark; do
        if [[ "$(gsettings get org.gnome.desktop.background "$key")" == "'file://$WALLPAPERS/"* ]]; then
            gsettings reset org.gnome.desktop.background "$key"
            say restored "default wallpaper ($key)"
        fi
    done

    # GTK3: previous settings.ini, otherwise write the restored theme and icons into it
    if [[ -f "$STATE/gtk3-settings.ini" ]]; then
        cp "$STATE/gtk3-settings.ini" "$GTK3_INI"
        say restored "$GTK3_INI"
    elif [[ -f "$GTK3_INI" ]] && grep -q "=Material-You" "$GTK3_INI"; then
        local theme icons
        theme=$(gsettings get org.gnome.desktop.interface gtk-theme | tr -d "'")
        icons=$(gsettings get org.gnome.desktop.interface icon-theme | tr -d "'")
        sed -i "s/^gtk-theme-name=.*/gtk-theme-name=$theme/; s/^gtk-icon-theme-name=.*/gtk-icon-theme-name=$icons/" "$GTK3_INI"
        say restored "$GTK3_INI"
    fi

    # GTK4: previous gtk.css, otherwise remove ours (libadwaita goes back to its own style)
    if [[ -f "$STATE/gtk4.css" ]]; then
        cp "$STATE/gtk4.css" "$GTK4_CSS"
        say restored "$GTK4_CSS"
    elif ours_gtk4_css "$GTK4_CSS"; then
        rm -f "$GTK4_CSS"
        say removed "$GTK4_CSS"
    fi
}

# The oldest <name>.bak-<date> is the file from before the install
restore_backup() {
    local dst="$1" oldest
    oldest=$(compgen -G "$dst.bak-*" | sort | head -1 || true)
    if [[ -n "$oldest" && ! -e "$dst" && ! -L "$dst" ]]; then
        mv "$oldest" "$dst"
        say restored "$dst"
    fi
}

uninstall() {
    local yes="${1:-}" answer
    if [[ "$yes" != "-y" ]]; then
        echo "Uninstall Material You for GNOME? The service, the Material GNOME extension and the generated"
        echo "themes and icons are removed; GNOME gets its previous settings back (or the defaults)."
        echo "The repository $REPO is not touched."
        read -r -p "Continue? [y/N] " answer
        [[ "$answer" == [yY]* ]] || { echo "Nothing was changed."; exit 0; }
    fi
    echo "Uninstalling"

    # 1. No more theme updates
    systemctl --user disable --now "$SERVICE" >/dev/null 2>&1 || true
    say stopped "service $SERVICE"

    # 2. Extension: disabled, the default shell theme comes back
    gnome-extensions disable "$EXT_UUID" 2>/dev/null || true
    dconf reset -f /org/gnome/shell/extensions/material-gnome/
    say removed "extension $EXT_UUID (and its settings)"

    # 3. GNOME settings
    restore_settings

    # 4. Links to the repository (only if they really point into it), previous files restored
    local pair src dst
    for pair in "${LINKS[@]}"; do
        src="$REPO/${pair%%|*}" dst="${pair#*|}"
        if [[ -L "$dst" && "$(readlink -f "$dst")" == "$(readlink -f "$src")" ]]; then
            rm "$dst"
            say removed "$dst"
        fi
        restore_backup "$dst"
    done
    systemctl --user daemon-reload 2>/dev/null || true

    # 5. Generated files
    local path
    for path in "${GENERATED[@]}" "$HOME"/.local/share/icons/Material-You-Tela-*; do
        if [[ -e "$path" || -L "$path" ]]; then
            rm -rf "$path"
            say removed "$path"
        fi
    done
    # Folders left empty
    rmdir "$HOME/.config/matugen/templates" "$HOME/.config/matugen" "$HOME/.themes" \
          "$HOME/.local/share/org.gnome.Ptyxis/palettes" "$(dirname "$WALLPAPER_XML")" 2>/dev/null || true

    # Status Tray only looks up its icons at startup: restarted, it picks up the restored icon theme
    if gnome-extensions info status-tray@keithvassallo.com 2>/dev/null | grep -q "ACTIVE"; then
        gnome-extensions disable status-tray@keithvassallo.com
        sleep 0.5
        gnome-extensions enable status-tray@keithvassallo.com
    fi

    rm -rf "$STATE"
    echo "Uninstalled. Log out and back in so that GNOME Shell forgets the extension."
    echo "To reinstall: $REPO/install.sh"
}

case "${1:-}" in
    "")                           install ;;
    --uninstall)                  uninstall "${2:-}" ;;
    -h|--help)                    usage ;;
    *)                            usage >&2; exit 2 ;;
esac
