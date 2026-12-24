#!/usr/bin/env python3
"""After matugen: GNOME accent, icon variant, Ptyxis palette, Ghostty themes, fish prompt colors and a reloadable GTK3 theme.

Usage: post.py <dark|light>
Prints shell assignments (ACCENT=…, ICONS=…, GTK3=…) that the main script applies.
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
# MATERIAL_YOU_PALETTE: another palette (the other style's, prepared ahead by the service)
pal = json.load(open(os.environ.get("MATERIAL_YOU_PALETTE") or os.path.join(CACHE, "palette.json")))
# --icons-only: only build the icon tint of this palette (nothing else written)
ICONS_ONLY = "--icons-only" in sys.argv[2:]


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


# 1. GNOME accent closest to the source color
ACCENTS = {"blue": "#3584e4", "teal": "#2190a4", "green": "#3a944a", "yellow": "#c88800",
           "orange": "#ed5b00", "red": "#e62d42", "pink": "#d56199", "purple": "#9141ac"}
sh, ss, _ = hsv(pal["source"])
if ss < 0.22:
    accent = "slate"
else:
    accent = min(ACCENTS, key=lambda k: hue_dist(sh, hsv(ACCENTS[k])[0]))

# 2. Tela-circle icons tinted with the M3 primary color (installed by the repository's install.sh)
#    Each tint is a "Material-You-Tela-<hex>" theme; changing the name reloads the icons live.
ICONS_HOME = os.path.join(HOME, ".local/share/icons")
TELA_SRC = os.path.join(HOME, ".local/share/material-you-gnome/tela-circle")
TELA_NAME = "Material-You-Tela"
KEEP_TINTS = 3  # tints kept on disk (~180 MB each)


def tela_color(theme):
    """Hex tint of a Material-You-Tela-<hex>[-light|-dark] theme, otherwise None."""
    if not theme.startswith(TELA_NAME + "-"):
        return None
    return theme[len(TELA_NAME) + 1:][:6]


def tela_icons():
    if not os.path.isfile(os.path.join(TELA_SRC, "install.sh")):
        return None
    color = pal["light"]["primary"].lstrip("#").lower()  # tone 40: saturated enough for folders
    base = "%s-%s" % (TELA_NAME, color)
    # Tela's script installs the base, then -light, then -dark: -dark present = complete install
    if not os.path.isdir(os.path.join(ICONS_HOME, base + "-dark")):
        try:
            subprocess.run(["bash", os.path.join(TELA_SRC, "install.sh"), "-n", TELA_NAME, "-d", ICONS_HOME, color],
                           cwd=TELA_SRC, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
        except (OSError, subprocess.CalledProcessError):
            return None
    # Tint used now: the most recent one (the cleanup keeps the most recent ones)
    for d in (base, base + "-light", base + "-dark"):
        try:
            os.utime(os.path.join(ICONS_HOME, d))
        except OSError:
            pass
    # Cleanup: keep the last KEEP_TINTS tints (the light and dark images of a wallpaper differ:
    # switching style does not rebuild the icons every time), plus the one still active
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


# Without Tela (install.sh not run, failed install): keep the current icon theme
icons = tela_icons()
if ICONS_ONLY:
    print("ICONS=%s" % (icons or ""))
    sys.exit(0)

# 3. Ptyxis palette (light + dark), ANSI colors harmonized toward the source hue
BASE = {1: 0.0, 2: 120 / 360, 3: 48 / 360, 4: 215 / 360, 5: 300 / 360, 6: 185 / 360}


def harmonize(h):
    d = (sh - h + 0.5) % 1.0 - 0.5          # signed distance toward the source hue
    return (h + max(-15 / 360, min(15 / 360, d * 0.5))) % 1.0


def ansi_colors(m):
    """The 16 ANSI colors of a style: harmonized hues, the greys from the M3 surfaces."""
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
    return col


def ansi(m):
    p = pal[m]
    col = ansi_colors(m)
    lines = ["Background=" + p["surface"], "Foreground=" + p["on_surface"], "Cursor=" + p["primary"]]
    lines += ["Color%d=%s" % (i, col[i]) for i in range(16)]
    return "\n".join(lines)


pdir = os.path.join(HOME, ".local/share/org.gnome.Ptyxis/palettes")
os.makedirs(pdir, exist_ok=True)
with open(os.path.join(pdir, "Material-You.palette"), "w") as f:
    f.write("[Palette]\nName=Material You\n\n[Light]\n%s\n\n[Dark]\n%s\n" % (ansi("light"), ansi("dark")))

# 3b. Ghostty themes, the same colors: one per style, which Ghostty picks itself with
#     theme = light:Material-You-Light,dark:Material-You-Dark (set by install.sh)
gdir = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.join(HOME, ".config"), "ghostty/themes")
os.makedirs(gdir, exist_ok=True)
for m, name in (("light", "Material-You-Light"), ("dark", "Material-You-Dark")):
    p, col = pal[m], ansi_colors(m)
    lines = ["# Material You (Material GNOME, lib/post.py): rewritten with each wallpaper"]
    lines += ["palette = %d=%s" % (i, col[i]) for i in range(16)]
    lines += ["background = " + p["surface"], "foreground = " + p["on_surface"],
              "cursor-color = " + p["primary"], "cursor-text = " + p["on_primary"],
              "selection-background = " + p["primary_container"],
              "selection-foreground = " + p["on_primary_container"],
              "split-divider-color = " + p["outline_variant"]]
    with open(os.path.join(gdir, name), "w") as f:
        f.write("\n".join(lines) + "\n")

# 3c. fish prompt (fish/material-you-prompt.fish): the style's colors, read again by every open
#     fish when this file changes
p = pal[mode]
roles = ("primary", "primary_container", "on_primary_container", "secondary_container",
         "on_secondary_container", "error", "on_surface_variant", "surface")
with open(os.path.join(CACHE, "prompt.fish.tmp"), "w") as f:
    f.write("# Material You prompt colors (lib/post.py), %s style\n" % mode)
    f.writelines("set -g material_you_%s %s\n" % (r, p[r].lstrip("#")) for r in roles)
os.replace(os.path.join(CACHE, "prompt.fish.tmp"), os.path.join(CACHE, "prompt.fish"))

# 4. GTK3 theme in two copies (a/b): changing the name forces GTK3 apps to reload live
try:
    cur = subprocess.run(["gsettings", "get", "org.gnome.desktop.interface", "gtk-theme"],
                         capture_output=True, text=True).stdout.strip().strip("'")
except OSError:
    cur = ""
gtk3 = "Material-You-GTK3-b" if cur == "Material-You-GTK3-a" else "Material-You-GTK3-a"
base = "adw-gtk3-dark" if mode == "dark" else "adw-gtk3"
colors = open(os.path.join(CACHE, "gtk3-colors.css")).read()
tdir = os.path.join(HOME, ".local/share/themes", gtk3)


def copy_base(version, stamp_file, files):
    """adw-gtk3 copied next to our colors, in <theme>/<version>/base: Flatpak apps cannot read
    /usr/share/themes, but they can read ~/.local/share/themes (install.sh shares it read-only), so
    the theme must not point outside it. Copied again only when the mode or adw-gtk3 changes.
    Returns the folder to import from, or None when adw-gtk3 is not installed."""
    src = None
    for d in ("/usr/share/themes", os.path.join(HOME, ".local/share/themes")):
        if os.path.isfile(os.path.join(d, base, version, stamp_file)):
            src = os.path.join(d, base, version)
            break
    if not src:
        return None
    st = os.stat(os.path.join(src, stamp_file))
    stamp = "%s %d %d\n" % (src, st.st_mtime_ns, st.st_size)
    bdir = os.path.join(tdir, version, "base")
    try:
        same = open(os.path.join(bdir, ".source")).read() == stamp
    except OSError:
        same = False
    if not same:
        shutil.rmtree(bdir, ignore_errors=True)
        os.makedirs(bdir)
        for name in files:
            if os.path.isfile(os.path.join(src, name)):
                shutil.copy(os.path.join(src, name), bdir)
        if os.path.isdir(os.path.join(src, "assets")):
            shutil.copytree(os.path.join(src, "assets"), os.path.join(bdir, "assets"))
        with open(os.path.join(bdir, ".source"), "w") as f:
            f.write(stamp)
    return src


# GTK3 apps: adw-gtk3 plus our colors
os.makedirs(os.path.join(tdir, "gtk-3.0"), exist_ok=True)
imported = "file:///usr/share/themes/%s/gtk-3.0/gtk.css" % base
if copy_base("gtk-3.0", "gtk.css", ["gtk.css"]):
    imported = "base/gtk.css"
with open(os.path.join(tdir, "gtk-3.0", "gtk.css"), "w") as f:
    f.write('@import url("%s");\n\n%s' % (imported, colors))

# GTK4 apps WITHOUT libadwaita read this theme (libadwaita apps ignore it): adw-gtk3's copy of the
# libadwaita stylesheet, so that they look like the others and take the same CSS variables from
# ~/.config/gtk-4.0/gtk.css; switching a/b reloads them live. The GTK3 named colors are given too
# (theme_bg_color…), for apps that look them up to paint their own widgets.
os.makedirs(os.path.join(tdir, "gtk-4.0"), exist_ok=True)
named = """
@define-color theme_bg_color @window_bg_color;
@define-color theme_fg_color @window_fg_color;
@define-color theme_base_color @view_bg_color;
@define-color theme_text_color @view_fg_color;
@define-color theme_selected_bg_color @accent_bg_color;
@define-color theme_selected_fg_color @accent_fg_color;
@define-color theme_unfocused_bg_color @window_bg_color;
@define-color theme_unfocused_fg_color @window_fg_color;
@define-color theme_unfocused_base_color @view_bg_color;
@define-color theme_unfocused_text_color @view_fg_color;
@define-color theme_unfocused_selected_bg_color @accent_bg_color;
@define-color theme_unfocused_selected_fg_color @accent_fg_color;
"""
if copy_base("gtk-4.0", "libadwaita.css", ["gtk.css", "gtk-dark.css", "libadwaita.css", "libadwaita-tweaks.css"]):
    for name in ("gtk.css", "gtk-dark.css"):
        with open(os.path.join(tdir, "gtk-4.0", name), "w") as f:
            f.write('@import url("base/%s");\n\n%s%s' % (name, colors, named))
else:
    shutil.rmtree(os.path.join(tdir, "gtk-4.0"), ignore_errors=True)  # GTK's own theme, as before
with open(os.path.join(tdir, "index.theme"), "w") as f:
    f.write("[Desktop Entry]\nType=X-GNOME-Metatheme\nName=%s\n\n[X-GNOME-Metatheme]\nGtkTheme=%s\n" % (gtk3, gtk3))

# ArcMenu: its own theme ("override menu theme") in the palette, applied live by ArcMenu. Only the
# colors: its corner radius, border width and font size stay as set. Hover and keyboard selection on
# secondary_container, pressed with a 12 % state layer on top.
ARCMENU_DCONF = "/org/gnome/shell/extensions/arcmenu/"
if any(os.path.isdir(os.path.join(d, "gnome-shell/extensions/arcmenu@arcmenu.com"))
       for d in (os.path.join(HOME, ".local/share"), "/usr/share")):
    c = pal[mode]

    def css_rgb(h):
        return "'rgb(%d,%d,%d)'" % tuple(round(x * 255) for x in rgb(h))

    def mix(top, bottom, amount):
        return hexa(*(t * amount + b * (1 - amount) for t, b in zip(rgb(top), rgb(bottom))))

    arcmenu = {
        "menu-background-color": css_rgb(c["surface_container"]),
        "menu-foreground-color": css_rgb(c["on_surface"]),
        "menu-border-color": css_rgb(c["outline_variant"]),
        "menu-separator-color": css_rgb(c["outline_variant"]),
        "menu-item-hover-bg-color": css_rgb(c["secondary_container"]),
        "menu-item-hover-fg-color": css_rgb(c["on_secondary_container"]),
        "menu-item-active-bg-color": css_rgb(mix(c["on_secondary_container"], c["secondary_container"], 0.12)),
        "menu-item-active-fg-color": css_rgb(c["on_secondary_container"]),
        "override-menu-theme": "true",
    }
    for key, value in arcmenu.items():
        subprocess.run(["dconf", "write", ARCMENU_DCONF + key, value], check=False)

print("ACCENT=%s" % accent)
print("ICONS=%s" % (icons or ""))
print("GTK3=%s" % gtk3)
