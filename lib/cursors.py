#!/usr/bin/env python3
"""Bibata Modern cursors in the Material You colors.

Usage: cursors.py <dark|light> [BASE OUTLINE WATCH]
Without colors, they are read from ~/.cache/material-you/palette.json (written by matugen).
Prints the name of the cursor theme (Material-You-Bibata-<colors>), empty if the Bibata sources
are missing.

Bibata's SVG sources (https://github.com/ful1e5/Bibata_Cursor, downloaded by install.sh) use three
placeholder colors, the ones bibata.live replaces for its custom colors: #00FF00 for the fill,
#0000FF for the outline and #FF0000 for the background of the wait spinner. They are replaced here,
then each cursor is rendered at the usual sizes and written as an Xcursor file, with the names
and hotspots of Bibata's build configuration (configs/normal/x.build.toml). The recolored SVGs are
also kept as a scalable theme (cursors_scalable/<name>/, the format GNOME Shell 51 looks for first):
sharp at any scale.
"""
import glob
import json
import os
import shutil
import struct
import sys
import tomllib

import gi

gi.require_version("Rsvg", "2.0")
from gi.repository import Rsvg  # noqa: E402
import cairo  # noqa: E402

HOME = os.path.expanduser("~")
SRC = os.path.join(HOME, ".local/share/material-you-gnome/bibata")
ICONS_HOME = os.path.join(HOME, ".local/share/icons")
NAME = "Material-You-Bibata"
SIZES = [24, 32, 40, 48, 64, 72, 96]  # GNOME's cursor sizes, plus the fractional scaling steps
KEEP = 4  # color sets kept on disk (~2 MB each)


def colors(mode):
    """Fill, outline and spinner colors. The M3 container pair keeps the classic look: a light
    cursor with a dark outline in the light style, a dark cursor with a light outline in the dark one."""
    pal = json.load(open(os.path.join(HOME, ".cache/material-you/palette.json")))[mode]
    return pal["primary_container"], pal["on_primary_container"], pal["primary_container"]


def render(svg, size):
    handle = Rsvg.Handle.new_from_data(svg)
    surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size)
    ctx = cairo.Context(surface)
    viewport = Rsvg.Rectangle()
    viewport.x = viewport.y = 0
    viewport.width = viewport.height = size
    handle.render_document(ctx, viewport)
    surface.flush()
    return surface


def xcursor(images):
    """Xcursor file from (size, surface, xhot, yhot, delay): one image chunk per frame and size."""
    header, toc, chunk_header = 16, 12, 36
    pos = header + toc * len(images)
    out_toc, out_chunks = [], []
    for size, surface, xhot, yhot, delay in images:
        pixels = bytes(surface.get_data())  # premultiplied ARGB, native (little) endian: as Xcursor
        stride = surface.get_stride()
        if stride != size * 4:
            pixels = b"".join(pixels[y * stride:y * stride + size * 4] for y in range(size))
        out_toc.append(struct.pack("<III", 0xFFFD0002, size, pos))
        out_chunks.append(struct.pack("<IIIIIIIII", chunk_header, 0xFFFD0002, size, 1,
                                      size, size, xhot, yhot, delay) + pixels)
        pos += chunk_header + len(pixels)
    return struct.pack("<4sIII", b"Xcur", header, 0x10000, len(images)) + b"".join(out_toc + out_chunks)


def build(base, outline, watch, dest):
    config = tomllib.load(open(os.path.join(SRC, "configs/normal/x.build.toml"), "rb"))["cursors"]
    fallback = config.pop("fallback_settings")
    svg_dir = os.path.join(SRC, "svg/modern")
    swap = {b"#00FF00": base.upper().encode(), b"#0000FF": outline.upper().encode(),
            b"#FF0000": watch.upper().encode()}
    tmp = dest + ".tmp"
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(os.path.join(tmp, "cursors"))
    os.makedirs(os.path.join(tmp, "cursors_scalable"))
    for cursor in config.values():
        pattern = os.path.join(svg_dir, cursor["png"].removesuffix(".png").replace("-*", "/*-*") + ".svg")
        frames = sorted(glob.glob(pattern))
        if not frames:
            continue
        xhot = cursor.get("x_hotspot", fallback["x_hotspot"])
        yhot = cursor.get("y_hotspot", fallback["y_hotspot"])
        delay = cursor.get("x11_delay", fallback["x11_delay"]) if len(frames) > 1 else 0
        svgs = []
        for frame in frames:
            svg = open(frame, "rb").read()
            for old, new in swap.items():
                svg = svg.replace(old, new).replace(old.lower(), new)
            svgs.append(svg)
        images = [(size, render(svg, size), round(xhot * size / 256), round(yhot * size / 256), delay)
                  for size in SIZES for svg in svgs]
        name = cursor["x11_name"]
        with open(os.path.join(tmp, "cursors", name), "wb") as f:
            f.write(xcursor(images))
        # Scalable: the SVGs themselves, hotspots in SVG units (256 px canvas)
        scalable = os.path.join(tmp, "cursors_scalable", name)
        os.makedirs(scalable)
        meta = []
        for frame, svg in zip(frames, svgs):
            filename = os.path.basename(frame)
            with open(os.path.join(scalable, filename), "wb") as f:
                f.write(svg)
            entry = {"filename": filename, "hotspot_x": xhot, "hotspot_y": yhot, "nominal_size": 256}
            if delay:
                entry["delay"] = delay
            meta.append(entry)
        with open(os.path.join(scalable, "metadata.json"), "w") as f:
            json.dump(meta, f, indent=2)
        for link in cursor.get("x11_symlinks", []):
            for kind in ("cursors", "cursors_scalable"):
                if not os.path.lexists(os.path.join(tmp, kind, link)):
                    os.symlink(name, os.path.join(tmp, kind, link))
    with open(os.path.join(tmp, "index.theme"), "w") as f:
        f.write("[Icon Theme]\nName=%s\nComment=Bibata Modern in the Material You colors (%s, %s)\n"
                "Inherits=Adwaita\n" % (os.path.basename(dest), base, outline))
    shutil.rmtree(dest, ignore_errors=True)
    os.rename(tmp, dest)


def cleanup(current, active):
    themes = {d: os.path.getmtime(os.path.join(ICONS_HOME, d))
              for d in os.listdir(ICONS_HOME) if d.startswith(NAME + "-")}
    keep = set(sorted(themes, key=lambda d: themes[d], reverse=True)[:KEEP]) | {current, active}
    for d in themes:
        if d not in keep:
            shutil.rmtree(os.path.join(ICONS_HOME, d), ignore_errors=True)


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "dark"
    if not os.path.isfile(os.path.join(SRC, "configs/normal/x.build.toml")):
        print("")
        return
    base, outline, watch = sys.argv[2:5] if len(sys.argv) >= 5 else colors(mode)
    name = "%s-%s%s%s" % (NAME, base.lstrip("#").lower(), outline.lstrip("#").lower(), watch.lstrip("#").lower())
    dest = os.path.join(ICONS_HOME, name)
    if not os.path.isdir(os.path.join(dest, "cursors_scalable")):
        build(base, outline, watch, dest)
    os.utime(dest)
    active = os.environ.get("MATERIAL_YOU_CURSOR_ACTIVE", "")
    cleanup(name, active)
    print(name)


if __name__ == "__main__":
    main()
