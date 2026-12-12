#!/usr/bin/env bash
# Material You pour GNOME : installation et désinstallation.
#
#   ./install.sh                    installe ou met à jour (relançable sans risque)
#   ./install.sh --desinstaller     désinstalle et remet GNOME comme avant (-y : sans confirmation)
#   ./install.sh --aide
#
# Installation en liens symboliques vers ce dépôt : modifier un fichier du dépôt modifie directement
# la version utilisée. Un fichier déjà en place et différent est gardé en <nom>.bak-<date> (remis à la
# désinstallation). Les réglages de GNOME que le thème change sont notés avant la première
# installation, pour être remis tels quels à la désinstallation.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
DATA="$HOME/.local/share/material-you-gnome"
STATE="${XDG_STATE_HOME:-$HOME/.local/state}/material-you-gnome"
EXT_UUID="material-gnome@radinux.local"
SERVICE="material-you-gnome.service"

# source dans le dépôt -> emplacement installé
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

# Fichiers générés (thèmes, icônes, palette, cache) : retirés à la désinstallation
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

# Réglages que le thème change (chemins dconf) ; leur valeur d'avant est notée dans $STATE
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
# Fond d'écran par défaut du thème (paire clair/sombre), choisi à la première installation
DEFAULT_WALLPAPER=glass-pill

say() { printf '  %-7s %s\n' "$1" "$2"; }
ours_gtk4_css() { head -1 "$1" 2>/dev/null | grep -q "Material You pour libadwaita"; }
usage() { sed -n '2,11p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

# ------------------------------------------------------------------ installation

check_deps() {
    local missing=() cmd
    for cmd in matugen magick python3 git dconf gsettings gresource glib-compile-schemas gnome-extensions systemctl; do
        command -v "$cmd" >/dev/null || missing+=("$cmd")
    done
    if (( ${#missing[@]} )); then
        echo "Il manque : ${missing[*]}" >&2
        echo "(paquets : matugen, imagemagick, python, git, glib2, gnome-shell)" >&2
        exit 1
    fi
    if [[ ! -d /usr/share/themes/adw-gtk3 && ! -d "$HOME/.local/share/themes/adw-gtk3" ]]; then
        say note "adw-gtk3 n'est pas installé : les apps GTK3 garderont leur thème de base"
    fi
}

# Valeurs d'avant la première installation (une valeur déjà Material You compte comme « par défaut »)
FIRST_INSTALL=false
save_state() {
    [[ -f "$STATE/reglages" ]] && return
    FIRST_INSTALL=true
    mkdir -p "$STATE"
    local installed=false path value
    if [[ "$(dconf read /org/gnome/desktop/interface/gtk-theme)" == "'Material-You-"* ||
          "$(dconf read /org/gnome/desktop/interface/icon-theme)" == "'Material-You-"* ]]; then
        installed=true
    fi
    {
        echo "# Réglages avant l'installation de Material You ($STAMP) ; vide = valeur par défaut de GNOME"
        while read -r path; do
            value=$(dconf read "$path")
            # Déjà installé avant ce fichier : l'accent et tout ce qui est Material You viennent de nous
            if [[ "$value" == "'Material-You"* || "$value" == *"/backgrounds/material-gnome/"* ]] ||
               { $installed && [[ "$path" == */accent-color ]]; }; then
                value=""
            fi
            echo "$path=$value"
        done < <(settings_paths)
    } > "$STATE/reglages"
    if [[ -f "$GTK4_CSS" ]] && ! ours_gtk4_css "$GTK4_CSS"; then
        cp "$GTK4_CSS" "$STATE/gtk4.css"
    fi
    if [[ -f "$GTK3_INI" ]] && ! grep -q "=Material-You" "$GTK3_INI"; then
        cp "$GTK3_INI" "$STATE/gtk3-settings.ini"
    fi
    say noté "réglages d'avant dans $STATE"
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
            rm -rf "$dst"                      # copie identique : inutile de la garder
        else
            mv "$dst" "$dst.bak-$STAMP"
            say sauvé "$dst.bak-$STAMP"
        fi
    fi
    ln -s "$src" "$dst"
    say lien "$dst"
}

install() {
    check_deps
    echo "Installation depuis $REPO"
    save_state
    local pair
    for pair in "${LINKS[@]}"; do
        link "${pair%%|*}" "${pair#*|}"
    done

    # Icônes Tela-circle : sources figées sur une version relue, teintées ensuite par post.py
    local tela_url="https://github.com/vinceliuice/Tela-circle-icon-theme.git"
    local tela_commit="ee3cf47bcb05c3d99a0860b54254d2ff3d1d2c69"
    local tela_dir="$DATA/tela-circle"
    if [[ "$(git -C "$tela_dir" rev-parse HEAD 2>/dev/null)" != "$tela_commit" ]]; then
        echo "Téléchargement de Tela-circle ($tela_commit)…"
        rm -rf "$tela_dir"
        git init -q "$tela_dir"
        git -C "$tela_dir" fetch -q --depth 1 "$tela_url" "$tela_commit"
        git -C "$tela_dir" checkout -q FETCH_HEAD
    fi
    say ok "Tela-circle $(git -C "$tela_dir" rev-parse --short HEAD)"

    # Fonds d'écran Material GNOME dans Paramètres > Apparence (clair/sombre par paire)
    mkdir -p "$(dirname "$WALLPAPER_XML")"
    sed "s|@DIR@|$WALLPAPERS|g" "$REPO/wallpapers/material-gnome.xml.in" > "$WALLPAPER_XML"
    say ok "fonds d'écran ($(grep -c "<wallpaper " "$WALLPAPER_XML")) dans Paramètres > Apparence"
    if $FIRST_INSTALL; then
        gsettings set org.gnome.desktop.background picture-uri "file://$WALLPAPERS/$DEFAULT_WALLPAPER-l.jxl"
        gsettings set org.gnome.desktop.background picture-uri-dark "file://$WALLPAPERS/$DEFAULT_WALLPAPER-d.jxl"
        say ok "fond d'écran par défaut : $DEFAULT_WALLPAPER (l'ancien est remis à la désinstallation)"
    fi

    # Thème du shell : chargé par l'extension Material GNOME (plus par User Themes)
    if [[ "$(dconf read /org/gnome/shell/extensions/user-theme/name)" == "'Material-You'" ]]; then
        dconf write /org/gnome/shell/extensions/user-theme/name "''"
    fi
    glib-compile-schemas "$REPO/extension/$EXT_UUID/schemas"
    local was_enabled=false
    if gnome-extensions info "$EXT_UUID" 2>/dev/null | grep -q "ACTIVE"; then was_enabled=true; fi
    gnome-extensions enable "$EXT_UUID" 2>/dev/null || true

    # Service : applique le thème et le suit (fond d'écran, mode sombre)
    systemctl --user daemon-reload
    systemctl --user enable "$SERVICE" >/dev/null 2>&1
    systemctl --user restart "$SERVICE"
    say ok "service $SERVICE relancé"

    echo "Installé."
    $was_enabled || echo "Déconnecte-toi puis reconnecte-toi : GNOME Shell ne charge une nouvelle extension qu'à l'ouverture de session."
    echo "Pour tout retirer : $REPO/install.sh --desinstaller"
}

# ------------------------------------------------------------------ désinstallation

restore_settings() {
    local line path value
    if [[ -f "$STATE/reglages" ]]; then
        while IFS= read -r line; do
            [[ "$line" == /* ]] || continue
            path=${line%%=*} value=${line#*=}
            if [[ -n "$value" ]]; then dconf write "$path" "$value"; else dconf reset "$path"; fi
        done < "$STATE/reglages"
        say remis "réglages d'avant l'installation"
    else
        # Installé avant que les réglages d'origine soient notés : valeurs par défaut de GNOME
        while read -r path; do
            if [[ "$(dconf read "$path")" == "'Material-You"* || "$path" == */accent-color ]]; then
                dconf reset "$path"
            fi
        done < <(settings_paths)
        say remis "réglages par défaut de GNOME (thème GTK3, icônes, accent, palette Ptyxis)"
    fi

    # Fond d'écran : s'il est l'un des nôtres (retirés plus bas), retour au fond par défaut
    local key
    for key in picture-uri picture-uri-dark; do
        if [[ "$(gsettings get org.gnome.desktop.background "$key")" == "'file://$WALLPAPERS/"* ]]; then
            gsettings reset org.gnome.desktop.background "$key"
            say remis "fond d'écran par défaut ($key)"
        fi
    done

    # GTK3 : settings.ini d'avant, sinon on y reporte le thème et les icônes remis
    if [[ -f "$STATE/gtk3-settings.ini" ]]; then
        cp "$STATE/gtk3-settings.ini" "$GTK3_INI"
        say remis "$GTK3_INI"
    elif [[ -f "$GTK3_INI" ]] && grep -q "=Material-You" "$GTK3_INI"; then
        local theme icons
        theme=$(gsettings get org.gnome.desktop.interface gtk-theme | tr -d "'")
        icons=$(gsettings get org.gnome.desktop.interface icon-theme | tr -d "'")
        sed -i "s/^gtk-theme-name=.*/gtk-theme-name=$theme/; s/^gtk-icon-theme-name=.*/gtk-icon-theme-name=$icons/" "$GTK3_INI"
        say remis "$GTK3_INI"
    fi

    # GTK4 : gtk.css d'avant, sinon on retire le nôtre (libadwaita reprend son style)
    if [[ -f "$STATE/gtk4.css" ]]; then
        cp "$STATE/gtk4.css" "$GTK4_CSS"
        say remis "$GTK4_CSS"
    elif ours_gtk4_css "$GTK4_CSS"; then
        rm -f "$GTK4_CSS"
        say retiré "$GTK4_CSS"
    fi
}

# Le plus ancien <nom>.bak-<date> est le fichier d'avant l'installation
restore_backup() {
    local dst="$1" oldest
    oldest=$(compgen -G "$dst.bak-*" | sort | head -1 || true)
    if [[ -n "$oldest" && ! -e "$dst" && ! -L "$dst" ]]; then
        mv "$oldest" "$dst"
        say remis "$dst"
    fi
}

uninstall() {
    local yes="${1:-}" answer
    if [[ "$yes" != "-y" ]]; then
        echo "Désinstaller Material You pour GNOME ? Le service, l'extension Material GNOME, les thèmes et"
        echo "icônes générés sont retirés ; GNOME reprend ses réglages d'avant (ou ceux par défaut)."
        echo "Le dépôt $REPO n'est pas touché."
        read -r -p "Continuer ? [o/N] " answer
        [[ "$answer" == [oOyY]* ]] || { echo "Rien n'a été changé."; exit 0; }
    fi
    echo "Désinstallation"

    # 1. Plus de mise à jour du thème
    systemctl --user disable --now "$SERVICE" >/dev/null 2>&1 || true
    say arrêté "service $SERVICE"

    # 2. Extension : désactivée, le thème par défaut du shell revient
    gnome-extensions disable "$EXT_UUID" 2>/dev/null || true
    dconf reset -f /org/gnome/shell/extensions/material-gnome/
    say retiré "extension $EXT_UUID (et ses réglages)"

    # 3. Réglages de GNOME
    restore_settings

    # 4. Liens vers le dépôt (seulement s'ils pointent bien dans le dépôt), fichiers d'avant remis
    local pair src dst
    for pair in "${LINKS[@]}"; do
        src="$REPO/${pair%%|*}" dst="${pair#*|}"
        if [[ -L "$dst" && "$(readlink -f "$dst")" == "$(readlink -f "$src")" ]]; then
            rm "$dst"
            say retiré "$dst"
        fi
        restore_backup "$dst"
    done
    systemctl --user daemon-reload 2>/dev/null || true

    # 5. Fichiers générés
    local path
    for path in "${GENERATED[@]}" "$HOME"/.local/share/icons/Material-You-Tela-*; do
        if [[ -e "$path" || -L "$path" ]]; then
            rm -rf "$path"
            say retiré "$path"
        fi
    done
    # Dossiers devenus vides
    rmdir "$HOME/.config/matugen/templates" "$HOME/.config/matugen" "$HOME/.themes" \
          "$HOME/.local/share/org.gnome.Ptyxis/palettes" "$(dirname "$WALLPAPER_XML")" 2>/dev/null || true

    # Status Tray ne cherche ses icônes qu'au démarrage : relancé, il prend le thème d'icônes remis
    if gnome-extensions info status-tray@keithvassallo.com 2>/dev/null | grep -q "ACTIVE"; then
        gnome-extensions disable status-tray@keithvassallo.com
        sleep 0.5
        gnome-extensions enable status-tray@keithvassallo.com
    fi

    rm -rf "$STATE"
    echo "Désinstallé. Déconnecte-toi puis reconnecte-toi pour que GNOME Shell oublie l'extension."
    echo "Pour réinstaller : $REPO/install.sh"
}

case "${1:-}" in
    "")                           install ;;
    --desinstaller|--uninstall)   uninstall "${2:-}" ;;
    -h|--aide|--help)             usage ;;
    *)                            usage >&2; exit 2 ;;
esac
