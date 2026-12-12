#!/usr/bin/env bash
# Installe Material You pour GNOME en liens symboliques vers ce dépôt :
# modifier un fichier du dépôt modifie directement la version utilisée.
# Un fichier déjà en place et différent est gardé en <nom>.bak-<date>.
# Relançable sans risque.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
DATA="$HOME/.local/share/material-you-gnome"
EXT_UUID="material-gnome@radinux.local"

# source dans le dépôt -> emplacement installé
LINKS=(
    "bin/material-you-gnome|$HOME/.local/bin/material-you-gnome"
    "lib/post.py|$DATA/post.py"
    "lib/build-shell-template.py|$DATA/build-shell-template.py"
    "matugen/config.toml|$HOME/.config/matugen/config.toml"
    "matugen/templates/gtk.css|$HOME/.config/matugen/templates/gtk.css"
    "matugen/templates/gtk3.css|$HOME/.config/matugen/templates/gtk3.css"
    "matugen/templates/palette.json|$HOME/.config/matugen/templates/palette.json"
    "systemd/material-you-gnome.service|$HOME/.config/systemd/user/material-you-gnome.service"
    "extension/$EXT_UUID|$HOME/.local/share/gnome-shell/extensions/$EXT_UUID"
)

link() {
    local src="$REPO/$1" dst="$2"
    mkdir -p "$(dirname "$dst")"
    if [[ -L "$dst" && "$(readlink -f "$dst")" == "$(readlink -f "$src")" ]]; then
        echo "  ok      $dst"
        return
    fi
    if [[ -e "$dst" || -L "$dst" ]]; then
        if diff -rq "$src" "$dst" >/dev/null 2>&1; then
            rm -rf "$dst"                      # copie identique : inutile de la garder
        else
            mv "$dst" "$dst.bak-$STAMP"
            echo "  sauvé   $dst.bak-$STAMP"
        fi
    fi
    ln -s "$src" "$dst"
    echo "  lien    $dst"
}

echo "Liens vers $REPO :"
for pair in "${LINKS[@]}"; do
    link "${pair%%|*}" "${pair#*|}"
done

# Icônes Tela-circle : sources figées sur une version relue, teintées ensuite par post.py
TELA_URL="https://github.com/vinceliuice/Tela-circle-icon-theme.git"
TELA_COMMIT="ee3cf47bcb05c3d99a0860b54254d2ff3d1d2c69"
TELA_DIR="$DATA/tela-circle"
if [[ "$(git -C "$TELA_DIR" rev-parse HEAD 2>/dev/null)" != "$TELA_COMMIT" ]]; then
    echo "Téléchargement de Tela-circle ($TELA_COMMIT)…"
    rm -rf "$TELA_DIR"
    git init -q "$TELA_DIR"
    git -C "$TELA_DIR" fetch -q --depth 1 "$TELA_URL" "$TELA_COMMIT"
    git -C "$TELA_DIR" checkout -q FETCH_HEAD
fi
echo "  ok      Tela-circle $(git -C "$TELA_DIR" rev-parse --short HEAD)"

# Réglages dont le thème a besoin (anciennes valeurs dans docs/settings-backup.txt)
# Thème du shell : chargé par l'extension Material GNOME (plus par User Themes)
if [[ "$(dconf read /org/gnome/shell/extensions/user-theme/name)" == "'Material-You'" ]]; then
    dconf write /org/gnome/shell/extensions/user-theme/name "''"
fi
glib-compile-schemas "$REPO/extension/$EXT_UUID/schemas"
gnome-extensions enable "$EXT_UUID" 2>/dev/null || true

# Service : relance avec les fichiers du dépôt
systemctl --user daemon-reload
systemctl --user enable material-you-gnome.service >/dev/null 2>&1
systemctl --user restart material-you-gnome.service
echo "Service material-you-gnome relancé."
