#!/usr/bin/env bash
# Material You for GNOME: install and uninstall.
#
#   ./install.sh                  install or update (safe to run again)
#   ./install.sh --uninstall      uninstall and restore GNOME as it was (-y: no confirmation)
#   ./install.sh --gdm            also theme the login screen (GDM); asks for the administrator password
#   ./install.sh --browser        also theme Firefox and Zen (every profile; restart them once)
#   ./install.sh --gdm --browser  options combine
#   ./install.sh --help
#
# Missing packages are installed with pacman (Arch, CachyOS…; asks for the administrator password).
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
    "bin/material-you-gnome-gdm|$HOME/.local/bin/material-you-gnome-gdm"
    "lib/post.py|$DATA/post.py"
    "lib/cursors.py|$DATA/cursors.py"
    "lib/idle_apps.py|$DATA/idle_apps.py"
    "lib/build-shell-template.py|$DATA/build-shell-template.py"
    "matugen/config.toml|$HOME/.config/matugen/config.toml"
    "matugen/templates/gtk.css|$HOME/.config/matugen/templates/gtk.css"
    "matugen/templates/gtk3.css|$HOME/.config/matugen/templates/gtk3.css"
    "matugen/templates/palette.json|$HOME/.config/matugen/templates/palette.json"
    "systemd/$SERVICE|$HOME/.config/systemd/user/$SERVICE"
    "extension/$EXT_UUID|$HOME/.local/share/gnome-shell/extensions/$EXT_UUID"
    "wallpapers|$HOME/.local/share/backgrounds/material-gnome"
    "fish/material-you-prompt.fish|${XDG_CONFIG_HOME:-$HOME/.config}/fish/conf.d/material-you-prompt.fish"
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
    "${XDG_CONFIG_HOME:-$HOME/.config}/ghostty/themes/Material-You-Light"
    "${XDG_CONFIG_HOME:-$HOME/.config}/ghostty/themes/Material-You-Dark"
    "$HOME/.cache/material-you"
    "$WALLPAPER_XML"
    "$DATA"
)

# ArcMenu's button goes into the dock (in place of the launcher): Chromebook layout, hidden from the
# top bar, menu placed above its button
ARCMENU_UUID="arcmenu@arcmenu.com"
ARCMENU_SETTINGS=(
    "/org/gnome/shell/extensions/arcmenu/menu-layout='chromebook'"
    "/org/gnome/shell/extensions/arcmenu/menu-button-appearance='None'"
    "/org/gnome/shell/extensions/arcmenu/force-menu-location='Off'"
)
# Written by lib/post.py with each palette (ArcMenu's menu theme): recorded, restored on uninstall
ARCMENU_PALETTE_KEYS=(override-menu-theme menu-background-color menu-foreground-color menu-border-color
    menu-separator-color menu-item-hover-bg-color menu-item-hover-fg-color menu-item-active-bg-color
    menu-item-active-fg-color)

# Settings the theme changes (dconf paths); their previous value is recorded in $STATE
ptyxis_palette() {
    local prof
    prof=$(dconf read /org/gnome/Ptyxis/default-profile-uuid 2>/dev/null | tr -d "'")
    if [[ -n "$prof" ]]; then echo "/org/gnome/Ptyxis/Profiles/$prof/palette"; fi
}
settings_paths() {
    echo /org/gnome/desktop/interface/gtk-theme
    echo /org/gnome/desktop/interface/icon-theme
    echo /org/gnome/desktop/interface/cursor-theme
    echo /org/gnome/desktop/interface/accent-color
    echo /org/gnome/shell/extensions/user-theme/name
    echo /org/gnome/desktop/background/picture-uri
    echo /org/gnome/desktop/background/picture-uri-dark
    local setting
    for setting in "${ARCMENU_SETTINGS[@]}"; do echo "${setting%%=*}"; done
    for setting in "${ARCMENU_PALETTE_KEYS[@]}"; do echo "/org/gnome/shell/extensions/arcmenu/$setting"; done
    ptyxis_palette
}
# Login screen (install.sh --gdm): system files, the only ones that need the administrator password.
# GDM runs GNOME Shell as the gdm user, who cannot read the home folder: the theme is copied to GDM_DIR
# (owned by the user, so the service updates it without root) and loaded by a small extension.
GDM_EXT="material-gnome-gdm@radinux.local"
GDM_EXT_DIR="/usr/share/gnome-shell/extensions/$GDM_EXT"
GDM_DIR="/usr/local/share/material-gnome/gdm"
GDM_PROFILE="/etc/dconf/profile/gdm"
GDM_DB="/etc/dconf/db/gdm.d/90-material-gnome"
GDM_CURSOR="/usr/share/icons/Material-You-Bibata"

# Default wallpaper of the theme (light/dark pair), selected on the first install
DEFAULT_WALLPAPER=glass-pill

say() { printf '  %-8s %s\n' "$1" "$2"; }
ours_gtk4_css() { head -1 "$1" 2>/dev/null | grep -q "Material You for libadwaita\|Material You pour libadwaita"; }
usage() { sed -n '2,16p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

# ------------------------------------------------------------------ install

# Command → Arch package
DEPS=(matugen:matugen magick:imagemagick python3:python git:git dconf:dconf gsettings:glib2 gresource:glib2
      glib-compile-schemas:glib2 gnome-extensions:gnome-shell systemctl:systemd msgfmt:gettext)

missing_packages() {
    local dep packages=()
    for dep in "${DEPS[@]}"; do
        command -v "${dep%%:*}" >/dev/null || packages+=("${dep#*:}")
    done
    command -v python3 >/dev/null && python3 -I -c 'import gi' 2>/dev/null || packages+=(python-gobject)
    command -v python3 >/dev/null && python3 -I -c 'import cairo' 2>/dev/null || packages+=(python-cairo)
    command -v python3 >/dev/null && python3 -I -c 'import gi; gi.require_version("Rsvg", "2.0")' 2>/dev/null ||
        packages+=(librsvg)
    [[ -d /usr/share/themes/adw-gtk3 || -d "$HOME/.local/share/themes/adw-gtk3" ]] || packages+=(adw-gtk-theme)
    (( ${#packages[@]} )) && printf '%s\n' "${packages[@]}" | sort -u
    return 0
}

check_deps() {
    local packages
    mapfile -t packages < <(missing_packages)
    (( ${#packages[@]} )) || return 0
    if ! command -v pacman >/dev/null; then
        echo "Missing packages: ${packages[*]} (Arch names): install them, then run install.sh again." >&2
        exit 1
    fi
    echo "Installing the missing packages: ${packages[*]} (the administrator password is needed)"
    sudo pacman -S --needed --noconfirm "${packages[@]}"
    mapfile -t packages < <(missing_packages)
    if (( ${#packages[@]} )); then
        echo "Still missing: ${packages[*]}" >&2
        exit 1
    fi
    say ok "packages installed"
}

# Values before the first install (a value that is already Material You counts as "default")
FIRST_INSTALL=false
# A setting the theme changes that is not recorded yet (added by a newer version): recorded now
record_value() {
    local path="$1" value
    value=$(dconf read "$path")
    if [[ "$value" == "'Material-You"* || "$value" == *"/backgrounds/material-gnome/"* ]]; then value=""; fi
    echo "$path=$value"
}
save_state() {
    if [[ -f "$STATE/settings" ]]; then
        local path
        while read -r path; do
            grep -q "^$path=" "$STATE/settings" || record_value "$path" >> "$STATE/settings"
        done < <(settings_paths)
        return
    fi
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

    # Bibata cursors: SVG sources pinned to a reviewed commit, colored afterwards by cursors.py
    local bibata_url="https://github.com/ful1e5/Bibata_Cursor.git"
    local bibata_commit="ddb09273cde49faeb6a32282660ff4293f52d6e0"
    local bibata_dir="$DATA/bibata"
    if [[ "$(git -C "$bibata_dir" rev-parse HEAD 2>/dev/null)" != "$bibata_commit" ]]; then
        echo "Downloading Bibata ($bibata_commit)…"
        rm -rf "$bibata_dir"
        git init -q "$bibata_dir"
        git -C "$bibata_dir" fetch -q --depth 1 "$bibata_url" "$bibata_commit"
        git -C "$bibata_dir" checkout -q FETCH_HEAD
    fi
    say ok "Bibata $(git -C "$bibata_dir" rev-parse --short HEAD)"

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

    flatpak_share

    install_arcmenu
    install_ghostty

    # Service: applies the theme and follows it (wallpaper, dark style)
    systemctl --user daemon-reload
    systemctl --user enable "$SERVICE" >/dev/null 2>&1
    systemctl --user restart "$SERVICE"
    say ok "service $SERVICE restarted"

    echo "Installed."
    $was_enabled || echo "Log out and back in: GNOME Shell only loads a new extension at login."
    echo "To remove everything: $REPO/install.sh --uninstall"
}

install_gdm() {
    echo "Login screen (GDM): the administrator password is needed for the system files"
    if [[ -f "$GDM_PROFILE" ]] && ! grep -q "Material GNOME" "$GDM_PROFILE" && ! grep -q "^system-db:gdm$" "$GDM_PROFILE"; then
        echo "$GDM_PROFILE already exists without a system-db:gdm line: add that line, then run again." >&2
        exit 1
    fi
    sudo install -d -m 755 "$GDM_EXT_DIR"
    sudo install -m 644 "$REPO/gdm/$GDM_EXT/metadata.json" "$REPO/gdm/$GDM_EXT/extension.js" "$GDM_EXT_DIR/"
    say ok "extension $GDM_EXT_DIR"
    sudo install -d -m 755 -o "$(id -un)" -g "$(id -gn)" "$GDM_DIR"
    say ok "theme folder $GDM_DIR (yours: the service keeps it up to date)"
    if [[ ! -L "$GDM_CURSOR" ]]; then
        sudo ln -s "$GDM_DIR/cursor" "$GDM_CURSOR"
        say link "$GDM_CURSOR"
    fi
    # dconf: GDM's profile plus a "gdm" database that enables the extension and the cursors
    if [[ ! -f "$GDM_PROFILE" ]]; then
        {
            echo "# Material GNOME: GDM's default profile plus the gdm database (removed on uninstall)"
            if [[ -f /usr/share/dconf/profile/gdm ]]; then
                sed '/^user-db:/a system-db:gdm' /usr/share/dconf/profile/gdm
            else
                printf 'user-db:user\nsystem-db:gdm\nfile-db:/usr/share/gdm/greeter-dconf-defaults\n'
            fi
        } | sudo tee "$GDM_PROFILE" >/dev/null
        say ok "$GDM_PROFILE"
    fi
    sudo install -d -m 755 "$(dirname "$GDM_DB")"
    printf '%s\n' "# Material GNOME login screen" "[org/gnome/shell]" "enabled-extensions=['$GDM_EXT']" "" \
        "[org/gnome/desktop/interface]" "cursor-theme='Material-You-Bibata'" | sudo tee "$GDM_DB" >/dev/null
    sudo dconf update
    say ok "$GDM_DB"
    # Marker in this home folder: the service exports the theme, and --uninstall removes the system files,
    # only for the account that installed them (not from another home, a test folder for example)
    mkdir -p "$STATE"
    echo "$GDM_DIR" > "$STATE/gdm"
    "$HOME/.local/bin/material-you-gnome-gdm"
    echo "Login screen installed: it follows the wallpaper and the style of this session."
}

uninstall_gdm() {
    [[ -f "$STATE/gdm" ]] || return 0  # installed from another home folder (or never): not ours to remove
    [[ -e "$GDM_EXT_DIR" || -e "$GDM_DIR" || -L "$GDM_CURSOR" || -e "$GDM_DB" ]] || return 0
    echo "Login screen (GDM): the administrator password is needed to remove the system files"
    sudo rm -rf "$GDM_EXT_DIR" "$GDM_DIR" "$GDM_DB"
    [[ -L "$GDM_CURSOR" ]] && sudo rm "$GDM_CURSOR"
    if grep -q "Material GNOME" "$GDM_PROFILE" 2>/dev/null; then
        sudo rm "$GDM_PROFILE"
    fi
    sudo rmdir "$(dirname "$GDM_DB")" "$(dirname "$GDM_DIR")" 2>/dev/null || true
    sudo dconf update
    say removed "login screen theme (GDM is back to its default theme)"
}

# ------------------------------------------------------------------ uninstall

# Flatpak apps: read-only access to what the theme generates (GTK4 colors, GTK3 theme, icons and cursors),
# given in the user's global override. Only the entries added here are recorded, and removed on uninstall.
FLATPAK_FS=(xdg-config/gtk-4.0:ro xdg-data/themes:ro xdg-data/icons:ro)
FLATPAK_OVERRIDE="${XDG_DATA_HOME:-$HOME/.local/share}/flatpak/overrides/global"
flatpak_filesystems() {
    sed -n '/^\[Context\]/,/^\[/{s/^filesystems=//p}' "$FLATPAK_OVERRIDE" 2>/dev/null | tr ';' '\n' | sed '/^$/d'
}
flatpak_share() {
    command -v flatpak >/dev/null || return 0
    local entry name current added=()
    current=$(flatpak_filesystems)
    for entry in "${FLATPAK_FS[@]}"; do
        name=${entry%:ro}
        if grep -qxE "!$name(:.*)?" <<< "$current"; then
            say note "Flatpak: $name is denied in your override, left as is"
        elif ! grep -qxE "$name(:.*)?" <<< "$current"; then
            flatpak override --user --filesystem="$entry"
            added+=("$entry")
        fi
    done
    if (( ${#added[@]} )); then
        mkdir -p "$STATE"
        printf '%s\n' "${added[@]}" >> "$STATE/flatpak"
        say ok "Flatpak apps can read ${added[*]} (restart the open ones)"
    else
        say ok "Flatpak apps: theme, icons and cursors already shared"
    fi
}
flatpak_unshare() {
    [[ -s "$STATE/flatpak" && -f "$FLATPAK_OVERRIDE" ]] || return 0
    # Only our entries leave the filesystems= line; the rest of the override stays as it is
    python3 -I - "$FLATPAK_OVERRIDE" "$STATE/flatpak" <<'EOF'
import sys
path, ours = sys.argv[1], set(open(sys.argv[2]).read().split())
lines, section = [], None
for line in open(path).read().splitlines():
    if line.startswith("["):
        section = line
    elif section == "[Context]" and line.startswith("filesystems="):
        kept = [e for e in line[len("filesystems="):].split(";") if e and e not in ours]
        if not kept:
            continue
        line = "filesystems=" + ";".join(kept) + ";"
    lines.append(line)
open(path, "w").write("\n".join(lines) + "\n")
EOF
    say restored "Flatpak override ($(tr '\n' ' ' < "$STATE/flatpak"| sed 's/ $//') removed)"
}

# Firefox and Zen: browser/material-gnome.css in each profile's chrome folder, imported from userChrome.css.
# Its colors are the GTK3 theme's system colors, so open windows follow the palette live. The profiles
# changed are recorded in $STATE/browser and cleaned on uninstall (only from this home folder).
BROWSER_ROOTS=(
    "$HOME/.mozilla/firefox" "$HOME/.config/mozilla/firefox" "$HOME/.zen" "$HOME/.config/zen"
    "$HOME/.var/app/org.mozilla.firefox/.mozilla/firefox" "$HOME/.var/app/org.mozilla.firefox/config/mozilla/firefox"
    "$HOME/.var/app/app.zen_browser.zen/.zen" "$HOME/.var/app/app.zen_browser.zen/config/zen"
)
BROWSER_MARK="/* Material GNOME */"
BROWSER_PREF='user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true); // Material GNOME'
browser_profiles() {
    local root line rel=1
    for root in "${BROWSER_ROOTS[@]}"; do
        [[ -f "$root/profiles.ini" ]] || continue
        while IFS= read -r line; do
            line=${line%$'\r'}
            case "$line" in
                "["*) rel=1 ;;
                IsRelative=*) rel=${line#IsRelative=} ;;
                Path=*)
                    if [[ "$rel" == 1 ]]; then echo "$root/${line#Path=}"; else echo "${line#Path=}"; fi ;;
            esac
        done < "$root/profiles.ini"
    done | while IFS= read -r line; do [[ -d "$line" ]] && echo "$line"; done
}
install_browser() {
    local profile chrome css="$REPO/browser/material-gnome.css" count=0 tmp
    mkdir -p "$STATE"
    while IFS= read -r profile; do
        chrome="$profile/chrome"
        mkdir -p "$chrome"
        # A Flatpak browser cannot follow a link into this repository: it gets a copy
        if [[ "$profile" == "$HOME/.var/app/"* ]]; then
            cp "$css" "$chrome/material-gnome.css"
        else
            ln -sfn "$css" "$chrome/material-gnome.css"
        fi
        # @import must come before any other rule: first line of userChrome.css
        if ! grep -qF "$BROWSER_MARK" "$chrome/userChrome.css" 2>/dev/null; then
            tmp=$(mktemp)
            { echo "@import \"material-gnome.css\"; $BROWSER_MARK"; cat "$chrome/userChrome.css" 2>/dev/null || true; } > "$tmp"
            cat "$tmp" > "$chrome/userChrome.css"; rm -f "$tmp"   # in place: its permissions stay
        fi
        # Firefox only reads userChrome.css with this preference
        if ! grep -qF 'legacyUserProfileCustomizations.stylesheets", true' "$profile/prefs.js" "$profile/user.js" 2>/dev/null; then
            echo "$BROWSER_PREF" >> "$profile/user.js"
        fi
        grep -qxF "$profile" "$STATE/browser" 2>/dev/null || echo "$profile" >> "$STATE/browser"
        say ok "$profile"
        count=$((count + 1))
    done < <(browser_profiles)
    if (( count == 0 )); then
        echo "No Firefox or Zen profile found (start the browser once, then run again)."
        return 0
    fi
    echo "Firefox / Zen themed ($count profiles): restart them once; after that they follow the palette live."
}
uninstall_browser() {
    [[ -s "$STATE/browser" ]] || return 0
    local profile chrome tmp
    while IFS= read -r profile; do
        chrome="$profile/chrome"
        [[ -d "$profile" ]] || continue
        rm -f "$chrome/material-gnome.css"
        if [[ -f "$chrome/userChrome.css" ]]; then
            tmp=$(mktemp)
            grep -vF "$BROWSER_MARK" "$chrome/userChrome.css" > "$tmp" || true
            if grep -q '[^[:space:]]' "$tmp"; then cat "$tmp" > "$chrome/userChrome.css"; else rm -f "$chrome/userChrome.css"; fi
            rm -f "$tmp"
        fi
        if [[ -f "$profile/user.js" ]]; then
            tmp=$(mktemp)
            grep -vxF "$BROWSER_PREF" "$profile/user.js" > "$tmp" || true
            if grep -q '[^[:space:]]' "$tmp"; then cat "$tmp" > "$profile/user.js"; else rm -f "$profile/user.js"; fi
            rm -f "$tmp"
        fi
        rmdir "$chrome" 2>/dev/null || true
        say removed "Material GNOME from $profile"
    done < "$STATE/browser"
}

# ArcMenu, if missing: installed through GNOME Shell from extensions.gnome.org (GNOME asks for
# confirmation, and picks the version for this GNOME). Recorded in $STATE/arcmenu: removed on uninstall.
# Ghostty: its Material You themes (written by lib/post.py) chosen in its configuration, in a block of
# ours at the end (the last theme line wins), removed on uninstall. Ghostty reads config.ghostty, then
# config (which overrides it): the block goes into config when there is one
GHOSTTY_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/ghostty"
GHOSTTY_BEGIN="# >>> Material GNOME (install.sh): Material You colors, following the wallpaper and the style"
GHOSTTY_END="# <<< Material GNOME"
ghostty_config() {
    if [[ -f "$GHOSTTY_DIR/config" ]]; then echo "$GHOSTTY_DIR/config"; else echo "$GHOSTTY_DIR/config.ghostty"; fi
}
ghostty_unblock() {
    local file="$1"
    [[ -f "$file" ]] && grep -qxF "$GHOSTTY_BEGIN" "$file" || return 1
    sed -i "\|^$GHOSTTY_BEGIN\$|,\|^$GHOSTTY_END\$|d" "$file"
}
install_ghostty() {
    local file
    file=$(ghostty_config)
    ghostty_unblock "$GHOSTTY_DIR/config.ghostty" || true
    ghostty_unblock "$GHOSTTY_DIR/config" || true
    mkdir -p "$GHOSTTY_DIR"
    printf '%s\ntheme = light:Material-You-Light,dark:Material-You-Dark\n%s\n' "$GHOSTTY_BEGIN" "$GHOSTTY_END" >> "$file"
    if command -v ghostty >/dev/null; then
        say ok "Ghostty themed ($file)"
    else
        say ok "Ghostty themed for when it is installed ($file)"
    fi
}
uninstall_ghostty() {
    local file removed=false
    for file in "$GHOSTTY_DIR/config.ghostty" "$GHOSTTY_DIR/config"; do
        if ghostty_unblock "$file"; then
            removed=true
            # Created by us with nothing else in it
            [[ -s "$file" ]] || rm "$file"
        fi
    done
    $removed && say removed "Ghostty theme setting"
    return 0
}

install_arcmenu() {
    local answer setting
    if ! gnome-extensions info "$ARCMENU_UUID" >/dev/null 2>&1; then
        echo "ArcMenu (the dock launcher's menu): confirm its installation in the GNOME dialog…"
        answer=$(gdbus call --session --dest org.gnome.Shell.Extensions --object-path /org/gnome/Shell/Extensions \
            --method org.gnome.Shell.Extensions.InstallRemoteExtension "$ARCMENU_UUID" 2>/dev/null || true)
        if [[ "$answer" == *successful* ]]; then
            mkdir -p "$STATE"
            echo installed > "$STATE/arcmenu"
            say ok "ArcMenu installed"
        else
            say note "ArcMenu not installed: the dock launcher opens the app grid"
            return 0
        fi
    fi
    gnome-extensions enable "$ARCMENU_UUID" 2>/dev/null || true
    for setting in "${ARCMENU_SETTINGS[@]}"; do
        dconf write "${setting%%=*}" "${setting#*=}"
    done
    say ok "ArcMenu: Chromebook layout, its button in the dock"
}
uninstall_arcmenu() {
    [[ -f "$STATE/arcmenu" ]] || return 0  # there before us: kept
    gnome-extensions uninstall "$ARCMENU_UUID" 2>/dev/null || true
    say removed "ArcMenu (installed by Material GNOME)"
}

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
        echo "themes, icons and cursors are removed; GNOME gets its previous settings back (or the defaults)."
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

    # 3. GNOME settings, login screen
    restore_settings
    uninstall_gdm
    uninstall_browser
    uninstall_arcmenu
    uninstall_ghostty
    flatpak_unshare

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
    for path in "${GENERATED[@]}" "$HOME"/.local/share/icons/Material-You-Tela-* "$HOME"/.local/share/icons/Material-You-Bibata-*; do
        if [[ -e "$path" || -L "$path" ]]; then
            rm -rf "$path"
            say removed "$path"
        fi
    done
    # Folders left empty
    rmdir "$HOME/.config/matugen/templates" "$HOME/.config/matugen" "$HOME/.themes" \
          "$HOME/.local/share/org.gnome.Ptyxis/palettes" "$(dirname "$WALLPAPER_XML")" \
          "$GHOSTTY_DIR/themes" "$GHOSTTY_DIR" 2>/dev/null || true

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

# Options combine (./install.sh --gdm --browser); --uninstall takes -y
do_uninstall=false yes="" gdm=false browser=false
for arg in "$@"; do
    case "$arg" in
        --uninstall)  do_uninstall=true ;;
        -y|--yes)     yes=-y ;;
        --gdm)        gdm=true ;;
        --browser)    browser=true ;;
        -h|--help)    usage; exit 0 ;;
        *)            echo "Unknown option: $arg" >&2; usage >&2; exit 2 ;;
    esac
done
if $do_uninstall; then
    if $gdm || $browser; then
        echo "--uninstall removes everything (login screen and browsers included): no other option with it" >&2
        exit 2
    fi
    uninstall "$yes"
else
    install
    if $gdm; then install_gdm; fi
    if $browser; then install_browser; fi
fi
