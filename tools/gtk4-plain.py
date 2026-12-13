#!/usr/bin/env python3
"""A GTK4 window WITHOUT libadwaita (GTK's built-in theme), rendered offscreen into a PNG.

Usage: gtk4-plain.py <light|dark> <output.png>
Started by preview-gtk4.sh (scene "plain"): title bar, frames, list selection, sliders with marks,
switch, check boxes, spin button, text view, status bar, like a small utility app that paints its
window with the theme's theme_bg_color.
"""
import sys
import warnings

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Gsk", "4.0")
from gi.repository import GLib, Gsk, Gtk  # noqa: E402

SCHEME, OUT = sys.argv[1], sys.argv[2]


def label(text, **kw):
    return Gtk.Label(label=text, xalign=0, **kw)


def vbox(*children, spacing=10, margin=0):
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=spacing)
    for side in ("top", "bottom", "start", "end"):
        getattr(box, "set_margin_" + side)(margin)
    for c in children:
        box.append(c)
    return box


def row(*children):
    box = Gtk.Box(spacing=12)
    for c in children:
        box.append(c)
    return box


def scale(lower, upper, value, marks):
    s = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, lower, upper, 1)
    s.set_value(value)
    s.set_draw_value(False)
    s.set_hexpand(True)
    for v, caption in marks:
        s.add_mark(v, Gtk.PositionType.BOTTOM, caption)
    return s


def build():
    name = Gtk.Entry(placeholder_text="Name")
    msgs = Gtk.TextView(monospace=True)
    msgs.get_buffer().set_text("+020,0;00000;1\n######;#####;#")
    msgs.set_size_request(-1, 70)

    brokers = Gtk.ListBox()
    for b in ("broker.example.com", "test.example.org", "mqtt.example.net"):
        brokers.append(Gtk.ListBoxRow(child=label(b, margin_start=8, margin_top=6, margin_bottom=6)))
    brokers.select_row(brokers.get_row_at_index(0))

    data = vbox(
        label("Broker"), Gtk.Frame(child=brokers),
        label("Power: 4000 VA"),
        scale(0, 10000, 4000, [(v, {0: "0", 10000: "10 k"}.get(v)) for v in range(0, 10001, 500)]),
        label("Temperature: -3.4 °C"),
        scale(-300, 1000, -34, [(v, {-300: "-30", 0: "0", 1000: "100 °C"}.get(v)) for v in range(-300, 1001, 100)]),
        label("Door"), row(Gtk.Switch(active=False), label("Closed")),
        margin=12)
    data_frame = Gtk.Frame(label="Data", child=data)

    checks = vbox(*[Gtk.CheckButton(label=t, active=(i == 0), sensitive=(i < 3))
                    for i, t in enumerate(("Missing data", "Blocked", "Intermittent", "Corrupted"))], margin=12)
    mode = vbox(label("Manual/Auto"), row(Gtk.Switch(active=True), label("Auto")),
                label("Period"), row(Gtk.SpinButton.new_with_range(0.5, 60, 0.5), label("s")),
                Gtk.Button(label="Send", halign=Gtk.Align.START), margin=12)

    left = vbox(label("Meter name"), row(name, Gtk.Button(label="Change")),
                label("Messages"), Gtk.Frame(child=msgs), data_frame)
    right = vbox(Gtk.Frame(label="Faults", child=checks), Gtk.Frame(label="Transmission", child=mode),
                 Gtk.Button(label="Quit", halign=Gtk.Align.END, valign=Gtk.Align.END, vexpand=True))
    cols = Gtk.Box(spacing=18, homogeneous=True, margin_top=12, margin_bottom=12, margin_start=12, margin_end=12)
    cols.append(left)
    cols.append(right)
    status = label("[11:26:42] [Send] Topic: Example/Meters/Tux")
    status.add_css_class("monospace")
    status.set_margin_start(12)
    status.set_margin_top(6)
    status.set_margin_bottom(6)
    return vbox(cols, Gtk.Separator(), status, spacing=0)


def render(widget, paintable):
    w, h = widget.get_width(), widget.get_height()
    snap = Gtk.Snapshot()
    paintable.snapshot(snap, w, h)
    node = snap.to_node()
    if node is None:
        raise RuntimeError("nothing to draw")
    renderer = Gsk.CairoRenderer()
    renderer.realize_for_display(widget.get_display())
    tex = renderer.render_texture(node, None)
    renderer.unrealize()
    tex.save_to_png(OUT)


def on_activate(app):
    settings = Gtk.Settings.get_default()
    settings.set_property("gtk-enable-animations", False)
    settings.set_property("gtk-interface-color-scheme",
                          Gtk.InterfaceColorScheme.DARK if SCHEME == "dark" else Gtk.InterfaceColorScheme.LIGHT)
    win = Gtk.ApplicationWindow(application=app, title="Plain GTK4 app", default_width=760)
    try:
        win.set_child(build())
    except Exception:
        app.exit_code = 1
        app.quit()
        raise
    # Like some apps: the window background from the theme's named color, above the user's gtk.css
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", DeprecationWarning)
        found, bg = win.get_style_context().lookup_color("theme_bg_color")
    print("theme_bg_color:", bg.to_string() if found else "none", file=sys.stderr)
    if found:
        css = Gtk.CssProvider()
        css.load_from_string("window.background { background-color: %s; }" % bg.to_string())
        Gtk.StyleContext.add_provider_for_display(win.get_display(), css, Gtk.STYLE_PROVIDER_PRIORITY_USER + 1)
    # The whole window, title bar included
    paintable = Gtk.WidgetPaintable.new(win)
    win.present()

    def shoot():
        try:
            render(win, paintable)
        except Exception as exc:  # noqa: BLE001 — always quit, or the script hangs
            print("render failed:", exc, file=sys.stderr)
            app.exit_code = 1
        app.quit()
        return GLib.SOURCE_REMOVE

    GLib.timeout_add(1200, shoot)


app = Gtk.Application(application_id="local.material.plain")
app.exit_code = 0
app.connect("activate", on_activate)
app.run([])
sys.exit(app.exit_code)
