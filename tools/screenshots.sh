#!/usr/bin/env bash
# README screenshots (docs/screenshots/*.webp), taken in a headless GNOME Shell (tools/preview-shell.sh
# with PREVIEW_SHELL_SCREENSHOTS=1), in English, in the dark and light styles, with Blur my Shell when
# it is installed, plus the GTK4 widget gallery. Uses the current Material You theme files and wallpaper.
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
dest="$repo/docs/screenshots"
work=${XDG_RUNTIME_DIR:-/tmp}/material-gnome-screenshots
mkdir -p "$dest"
for scheme in dark light; do
    LANG=en_US.UTF-8 LANGUAGE=en_US LC_ALL=en_US.UTF-8 PREVIEW_SHELL_SCREENSHOTS=1 PREVIEW_SHELL_BLUR=1 \
        PREVIEW_SHELL_SCHEME=$scheme "$repo/tools/preview-shell.sh" "$work" >/dev/null
    for png in "$work/$scheme"-*.png; do
        magick "$png" -quality 90 "$dest/$(basename "$png" .png).webp"
    done
done
# GTK4 apps: widget gallery and split view (tools/preview-gtk4.sh)
"$repo/tools/preview-gtk4.sh" "$work/gtk4" >/dev/null
for scene in widgets panes; do
    for scheme in dark light; do
        magick "$work/gtk4/$scene-$scheme.png" -quality 90 "$dest/gtk4-$scene-$scheme.webp"
    done
done
ls -la "$dest"
