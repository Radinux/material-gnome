#!/usr/bin/env python3
"""Quits the GTK4 apps that run in the background without any window.

GTK only reads ~/.config/gtk-4.0/gtk.css when an app starts. Some apps keep running after their last
window is closed (GApplication services such as Files, Settings or Ptyxis): reopened, they would still
show the previous palette. After a palette change, material-you-gnome calls this script, which asks
those apps to quit (their "quit" action, like Ctrl+Q) when they have no window, are not busy and are
not writing (a file copy can go on without a window). Apps with an open window are left alone.

Usage: idle_apps.py [--dry-run]
"""
import os
import sys
import time
import xml.etree.ElementTree as ET

import gi

gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

DRY_RUN = "--dry-run" in sys.argv
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)


def call(name, path, iface, method, args=None, reply=None):
    try:
        return bus.call_sync(name, path, iface, method, args, GLib.VariantType(reply) if reply else None,
                             Gio.DBusCallFlags.NONE, 2000, None)
    except GLib.Error:
        return None


def cmdline(pid):
    try:
        return open("/proc/%d/cmdline" % pid, "rb").read().split(b"\0")
    except OSError:
        return []


def uses_gtk4(pid):
    try:
        return "libgtk-4.so" in open("/proc/%d/maps" % pid).read()
    except OSError:
        return False


def written(pid):
    try:
        for line in open("/proc/%d/io" % pid):
            if line.startswith("write_bytes:"):
                return int(line.split()[1])
    except OSError:
        pass
    return None


def children(name, path):
    r = call(name, path, "org.freedesktop.DBus.Introspectable", "Introspect", None, "(s)")
    if not r:
        return []
    return [n.get("name") for n in ET.fromstring(r.unpack()[0]).findall("node")]


def idle_services():
    names = call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "ListNames", None, "(as)")
    for name in names.unpack()[0] if names else []:
        if name.startswith(":") or name.startswith("org.freedesktop."):
            continue
        pid = call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus",
                   "GetConnectionUnixProcessID", GLib.Variant("(s)", (name,)), "(u)")
        if not pid:
            continue
        pid = pid.unpack()[0]
        if pid == os.getpid() or b"--gapplication-service" not in cmdline(pid) or not uses_gtk4(pid):
            continue
        # GApplication object path; GtkApplication exports each window under <path>/window/<id>
        path = "/" + name.replace(".", "/").replace("-", "_")
        if "window" in children(name, path) and children(name, path + "/window"):
            continue
        busy = call(name, path, "org.freedesktop.DBus.Properties", "Get",
                    GLib.Variant("(ss)", ("org.gtk.Application", "Busy")), "(v)")
        if busy and busy.unpack()[0]:
            continue
        actions = call(name, path, "org.gtk.Actions", "List", None, "(as)")
        if not actions or "quit" not in actions.unpack()[0]:
            continue
        yield name, path, pid


def main():
    candidates = list(idle_services())
    if not candidates:
        return
    before = {pid: written(pid) for _, _, pid in candidates}
    time.sleep(1)
    for name, path, pid in candidates:
        if before[pid] is None or written(pid) != before[pid]:
            continue  # writing files (a copy in progress?): left alone
        if not DRY_RUN:
            call(name, path, "org.gtk.Actions", "Activate", GLib.Variant("(sava{sv})", ("quit", [], {})))
        print(name)


if __name__ == "__main__":
    main()
