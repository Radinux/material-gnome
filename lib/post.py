#!/usr/bin/env python3
"""Après matugen : accent GNOME, variante d'icônes, palette Ptyxis et thème GTK3 rechargeable.

Usage : post.py <dark|light>
Affiche des affectations shell (ACCENT=…, ICONS=…, GTK3=…) que le script principal applique.
"""
import colorsys
import json
import os
import shutil
import subprocess
import sys

HOME = os.path.expanduser("~")
CACHE = os.path.join(HOME, ".cache/material-you")
mode = sys.argv[1] if len(sys.argv) > 1 else "dark"
pal = json.load(open(os.path.join(CACHE, "palette.json")))


def rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def hexa(r, g, b):
    return "#%02x%02x%02x" % tuple(round(max(0, min(1, x)) * 255) for x in (r, g, b))


def hsv(h):
    return colorsys.rgb_to_hsv(*rgb(h))


def hue_dist(a, b):
    d = abs(a - b) % 1.0
    return min(d, 1 - d)


# 1. Accent GNOME le plus proche de la couleur source
ACCENTS = {"blue": "#3584e4", "teal": "#2190a4", "green": "#3a944a", "yellow": "#c88800",
           "orange": "#ed5b00", "red": "#e62d42", "pink": "#d56199", "purple": "#9141ac"}
sh, ss, _ = hsv(pal["source"])
if ss < 0.22:
    accent = "slate"
else:
    accent = min(ACCENTS, key=lambda k: hue_dist(sh, hsv(ACCENTS[k])[0]))

# 2. Icônes Tela-circle teintées avec la couleur primary M3 (installées par install.sh du dépôt)
#    Chaque teinte est un thème « Material-You-Tela-<hex> » ; changer de nom recharge les icônes en direct.
ICONS_HOME = os.path.join(HOME, ".local/share/icons")
TELA_SRC = os.path.join(HOME, ".local/share/material-you-gnome/tela-circle")
TELA_NAME = "Material-You-Tela"
KEEP_TINTS = 3  # teintes gardées sur le disque (~180 Mo chacune)


def tela_color(theme):
    """Teinte hexadécimale d'un thème Material-You-Tela-<hex>[-light|-dark], sinon None."""
    if not theme.startswith(TELA_NAME + "-"):
        return None
    return theme[len(TELA_NAME) + 1:][:6]


def tela_icons():
    if not os.path.isfile(os.path.join(TELA_SRC, "install.sh")):
        return None
    color = pal["light"]["primary"].lstrip("#").lower()  # ton 40 : assez saturé pour les dossiers
    base = "%s-%s" % (TELA_NAME, color)
    # Le script de Tela installe la base, puis -light, puis -dark : -dark présent = installation complète
    if not os.path.isdir(os.path.join(ICONS_HOME, base + "-dark")):
        try:
            subprocess.run(["bash", os.path.join(TELA_SRC, "install.sh"), "-n", TELA_NAME, "-d", ICONS_HOME, color],
                           cwd=TELA_SRC, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
        except (OSError, subprocess.CalledProcessError):
            return None
    # Teinte utilisée maintenant : la plus récente (le ménage garde les plus récentes)
    for d in (base, base + "-light", base + "-dark"):
        try:
            os.utime(os.path.join(ICONS_HOME, d))
        except OSError:
            pass
    # Ménage : on garde les KEEP_TINTS dernières teintes (clair et sombre d'un même fond n'ont pas la même :
    # basculer de style ne refabrique pas les icônes à chaque fois), plus celle encore active
    try:
        active = subprocess.run(["gsettings", "get", "org.gnome.desktop.interface", "icon-theme"],
                                capture_output=True, text=True).stdout.strip().strip("'")
    except OSError:
        active = ""
    tints = {}
    for d in os.listdir(ICONS_HOME):
        c = tela_color(d)
        if c:
            try:
                tints[c] = max(tints.get(c, 0), os.path.getmtime(os.path.join(ICONS_HOME, d)))
            except OSError:
                pass
    keep = set(sorted(tints, key=tints.get, reverse=True)[:KEEP_TINTS]) | {color, tela_color(active)}
    for d in os.listdir(ICONS_HOME):
        c = tela_color(d)
        if c and c not in keep:
            shutil.rmtree(os.path.join(ICONS_HOME, d), ignore_errors=True)
    return base + ("-dark" if mode == "dark" else "")


# Sans Tela (install.sh pas lancé, échec de l'installation) : on garde le thème d'icônes actuel
icons = tela_icons()

# 3. Palette Ptyxis (clair + sombre), couleurs ANSI harmonisées vers la teinte source
BASE = {1: 0.0, 2: 120 / 360, 3: 48 / 360, 4: 215 / 360, 5: 300 / 360, 6: 185 / 360}


def harmonize(h):
    d = (sh - h + 0.5) % 1.0 - 0.5          # écart signé vers la teinte source
    return (h + max(-15 / 360, min(15 / 360, d * 0.5))) % 1.0


def ansi(m):
    p = pal[m]
    light, sat = (0.40, 0.62) if m == "light" else (0.68, 0.55)
    blight, bsat = (0.48, 0.70) if m == "light" else (0.78, 0.62)
    col = {}
    for i, h in BASE.items():
        hh = harmonize(h)
        col[i] = hexa(*colorsys.hls_to_rgb(hh, light, sat))
        col[i + 8] = hexa(*colorsys.hls_to_rgb(hh, blight, bsat))
    if m == "dark":
        col[0], col[7], col[8], col[15] = p["surface_container_highest"], p["on_surface_variant"], p["outline"], p["on_surface"]
    else:
        col[0], col[7], col[8], col[15] = p["on_surface"], p["surface_container_highest"], p["outline"], p["surface_container_low"]
    lines = ["Background=" + p["surface"], "Foreground=" + p["on_surface"], "Cursor=" + p["primary"]]
    lines += ["Color%d=%s" % (i, col[i]) for i in range(16)]
    return "\n".join(lines)


pdir = os.path.join(HOME, ".local/share/org.gnome.Ptyxis/palettes")
os.makedirs(pdir, exist_ok=True)
with open(os.path.join(pdir, "Material-You.palette"), "w") as f:
    f.write("[Palette]\nName=Material You\n\n[Light]\n%s\n\n[Dark]\n%s\n" % (ansi("light"), ansi("dark")))

# 4. Thème GTK3 en deux copies (a/b) : changer de nom force les apps GTK3 à recharger en direct
try:
    cur = subprocess.run(["gsettings", "get", "org.gnome.desktop.interface", "gtk-theme"],
                         capture_output=True, text=True).stdout.strip().strip("'")
except OSError:
    cur = ""
gtk3 = "Material-You-GTK3-b" if cur == "Material-You-GTK3-a" else "Material-You-GTK3-a"
base = "adw-gtk3-dark" if mode == "dark" else "adw-gtk3"
colors = open(os.path.join(CACHE, "gtk3-colors.css")).read()
tdir = os.path.join(HOME, ".local/share/themes", gtk3, "gtk-3.0")
os.makedirs(tdir, exist_ok=True)
with open(os.path.join(tdir, "gtk.css"), "w") as f:
    f.write('@import url("file:///usr/share/themes/%s/gtk-3.0/gtk.css");\n\n%s' % (base, colors))
with open(os.path.join(HOME, ".local/share/themes", gtk3, "index.theme"), "w") as f:
    f.write("[Desktop Entry]\nType=X-GNOME-Metatheme\nName=%s\n\n[X-GNOME-Metatheme]\nGtkTheme=%s\n" % (gtk3, gtk3))

print("ACCENT=%s" % accent)
print("ICONS=%s" % (icons or ""))
print("GTK3=%s" % gtk3)
