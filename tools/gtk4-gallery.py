#!/usr/bin/env python3
"""Gallery of libadwaita widgets rendered offscreen into a PNG.

Usage: gtk4-gallery.py <light|dark> <output.png> [widgets|dialog|panes]
Started by preview-gtk4.sh (headless mutter, test gtk.css through XDG_CONFIG_HOME).
"""
import sys

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
gi.require_version("Gsk", "4.0")
from gi.repository import Adw, Gdk, GLib, Gsk, Gtk  # noqa: E402

SCHEME, OUT = sys.argv[1], sys.argv[2]
SCENE = sys.argv[3] if len(sys.argv) > 3 else "widgets"


def section(title):
    lbl = Gtk.Label(label=title, xalign=0)
    lbl.add_css_class("heading")
    return lbl


def hbox(*children, spacing=12):
    box = Gtk.Box(spacing=spacing)
    for c in children:
        box.append(c)
    return box


def button(label=None, icon=None, classes=(), checked=False, sensitive=True):
    b = Gtk.ToggleButton() if checked else Gtk.Button()
    if label and icon:
        b.set_child(Adw.ButtonContent(label=label, icon_name=icon))
    elif label:
        b.set_label(label)
    else:
        b.set_icon_name(icon)
    for c in classes:
        b.add_css_class(c)
    if checked:
        b.set_active(True)
    b.set_sensitive(sensitive)
    return b


def check(active, radio=False, group=None, label=None, inconsistent=False):
    c = Gtk.CheckButton(label=label)
    if group is not None:
        c.set_group(group)
    c.set_active(active)
    c.set_inconsistent(inconsistent)
    return c


def build():
    view = Adw.ToolbarView()
    view.add_css_class("background")  # window background in the render

    # Header bar: flat buttons, active toggle button, view switcher
    hb = Adw.HeaderBar()
    hb.pack_start(button(icon="list-add-symbolic"))
    hb.pack_start(button(icon="system-search-symbolic", checked=True))
    stack = Adw.ViewStack()
    for name, title, icon in (("a", "Music", "folder-music-symbolic"),
                              ("b", "Pictures", "folder-pictures-symbolic"),
                              ("c", "Videos", "folder-videos-symbolic")):
        stack.add_titled_with_icon(Gtk.Box(), name, title, icon)
    switcher = Adw.ViewSwitcher(stack=stack, policy=Adw.ViewSwitcherPolicy.WIDE)
    hb.set_title_widget(switcher)
    menu = Gtk.MenuButton(icon_name="open-menu-symbolic")
    hb.pack_end(menu)
    view.add_top_bar(hb)

    tabview = Adw.TabView()
    for t in ("Document 1", "Notes", "Draft"):
        page = tabview.append(Gtk.Box())
        page.set_title(t)
    tabview.set_selected_page(tabview.get_nth_page(1))
    view.add_top_bar(Adw.TabBar(view=tabview, autohide=False))

    cols = Gtk.Box(spacing=24, margin_top=18, margin_bottom=18, margin_start=18, margin_end=18)

    # Column 1: buttons, controls
    c1 = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12, width_request=420)
    c1.append(section("Buttons"))
    c1.append(hbox(button("Normal"), button("Confirm", classes=["suggested-action"]),
                   button("Delete", classes=["destructive-action"])))
    c1.append(hbox(button("Flat", classes=["flat"]), button("Pill", classes=["pill"]),
                   button(icon="edit-copy-symbolic", classes=["circular"]),
                   button("Active", checked=True), button("Insensitive", sensitive=False)))
    linked = hbox(button("Day"), button("Week", checked=True), button("Month"), spacing=0)
    linked.add_css_class("linked")
    split = Adw.SplitButton(label="Open")
    c1.append(hbox(linked, split))
    tg = Adw.ToggleGroup()
    for name, lbl in (("list", "List"), ("grid", "Grid"), ("cols", "Columns")):
        tg.add(Adw.Toggle(name=name, label=lbl))
    tg.set_active_name("grid")
    c1.append(hbox(tg, Gtk.DropDown.new_from_strings(["English", "Français"])))

    c1.append(section("Switches, check boxes, radio buttons"))
    s_off, s_on, s_dis = Gtk.Switch(), Gtk.Switch(active=True), Gtk.Switch(active=True, sensitive=False)
    for s in (s_off, s_on, s_dis):
        s.set_valign(Gtk.Align.CENTER)
    c1.append(hbox(s_off, s_on, s_dis,
                   check(False, label="Check"), check(True, label="Checked"),
                   check(False, inconsistent=True, label="Mixed")))
    r1 = check(True, label="Radio A")
    c1.append(hbox(r1, check(False, group=r1, label="Radio B")))

    # Forced states (no pointer offscreen): hover, then press
    c1.append(section("Hover / press"))
    hover, press = Gtk.StateFlags.PRELIGHT, Gtk.StateFlags.PRELIGHT | Gtk.StateFlags.ACTIVE
    forced = [(Gtk.Switch(valign=Gtk.Align.CENTER), hover),
              (Gtk.Switch(active=True, valign=Gtk.Align.CENTER), hover),
              (Gtk.Switch(active=True, valign=Gtk.Align.CENTER), press),
              (check(False), hover), (check(True), hover),
              (button("Hover"), hover), (button("Active", checked=True), hover)]
    for w, flags in forced:
        w.set_state_flags(flags, False)
        # check buttons draw their state on the check node, a child of the widget
        child = w.get_first_child()
        if isinstance(w, Gtk.CheckButton) and child is not None:
            child.set_state_flags(flags, False)
    c1.append(hbox(*[w for w, _ in forced]))

    c1.append(section("Slider and progress"))
    scale = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, 0, 100, 1)
    scale.set_value(40)
    scale.set_hexpand(True)
    c1.append(scale)
    pb = Gtk.ProgressBar(fraction=0.65)
    c1.append(pb)

    c1.append(section("Entries"))
    e1 = Gtk.Entry(placeholder_text="File name")
    e2 = Gtk.Entry(text="Typed text")
    c1.append(hbox(e1, e2))
    search = Gtk.SearchEntry(placeholder_text="Search")
    spin = Gtk.SpinButton.new_with_range(0, 100, 1)
    spin.set_value(12)
    c1.append(hbox(search, spin))

    # Column 2: preference lists, sidebar
    c2 = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12, width_request=420)
    group = Adw.PreferencesGroup(title="Preferences")
    r = Adw.SwitchRow(title="Dark mode", subtitle="Follows the system setting", active=True)
    group.add(r)
    group.add(Adw.ActionRow(title="Activatable row", activatable=True,
                            subtitle="With an arrow"))
    group.add(Adw.ComboRow(title="Size", model=Gtk.StringList.new(["Small", "Medium", "Large"])))
    group.add(Adw.EntryRow(title="Name"))
    group.add(Adw.SpinRow.new_with_range(0, 10, 1))
    exp = Adw.ExpanderRow(title="Advanced", subtitle="Expander row", expanded=True)
    exp.add_row(Adw.ActionRow(title="Hidden option"))
    exp.add_row(Adw.SwitchRow(title="Other option"))
    group.add(exp)
    c2.append(group)
    group2 = Adw.PreferencesGroup()
    group2.add(Adw.ButtonRow(title="Apply", start_icon_name="emblem-ok-symbolic"))
    c2.append(group2)

    sidebar = Gtk.ListBox()
    sidebar.add_css_class("navigation-sidebar")
    for icon, lbl in (("user-home-symbolic", "Home"),
                      ("folder-download-symbolic", "Downloads"),
                      ("user-trash-symbolic", "Trash")):
        row = Gtk.ListBoxRow(child=hbox(Gtk.Image(icon_name=icon), Gtk.Label(label=lbl)))
        sidebar.append(row)
    sidebar.select_row(sidebar.get_row_at_index(1))
    c2.append(section("Sidebar"))
    c2.append(sidebar)

    # Default / Dark thumbnails of Settings → Appearance, with the Settings stylesheet
    # (application priority, below the theme): the selection ring must hug the thumbnail
    settings_css = Gtk.CssProvider()
    settings_css.load_from_string("""
        .background-preview-button { background: none; border-radius: 9px; padding: 3px;
                                     box-shadow: none; outline: none; }
        .background-preview-button:checked { box-shadow: 0 0 0 3px var(--accent-bg-color); }
        .preview-thumbnail { border-radius: 6px; min-width: 120px; min-height: 75px;
                           background: linear-gradient(135deg, #a7b4ff, #e7a3d3); }
    """)
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), settings_css,
                                              Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
    previews = []
    for active in (False, True):
        thumb = Gtk.Box()
        thumb.add_css_class("preview-thumbnail")
        toggle = Gtk.ToggleButton(child=thumb, active=active)
        toggle.add_css_class("background-preview-button")
        if previews:
            toggle.set_group(previews[0])
        previews.append(toggle)
    c2.append(section("Thumbnails (Settings → Appearance)"))
    c2.append(hbox(*previews, spacing=24))

    card = Gtk.Label(label="Card (.card)", margin_top=24, margin_bottom=24)
    card.add_css_class("card")
    c2.append(card)

    cols.append(c1)
    cols.append(c2)
    view.set_content(cols)
    return view


def render(widget, paintable):
    w, h = widget.get_width(), widget.get_height()
    snap = Gtk.Snapshot()
    paintable.snapshot(snap, w, h)
    node = snap.to_node()
    if node is None:
        raise RuntimeError("nothing to draw (%dx%d, mapped=%s)" % (w, h, widget.get_mapped()))
    renderer = Gsk.CairoRenderer()
    renderer.realize_for_display(widget.get_display())
    tex = renderer.render_texture(node, None)
    renderer.unrealize()
    tex.save_to_png(OUT)


def build_panes():
    """Files-like split view: sidebar + content, each in an AdwToolbarView."""
    def toolbar(child, title):
        tv = Adw.ToolbarView()
        hb = Adw.HeaderBar(title_widget=Adw.WindowTitle(title=title))
        tv.add_top_bar(hb)
        tv.set_content(child)
        return tv

    sidebar = Gtk.ListBox()
    sidebar.add_css_class("navigation-sidebar")
    for icon, lbl in (("document-open-recent-symbolic", "Recent"), ("starred-symbolic", "Starred"),
                      ("user-home-symbolic", "Home"), ("folder-documents-symbolic", "Documents"),
                      ("folder-download-symbolic", "Downloads"), ("folder-music-symbolic", "Music"),
                      ("user-trash-symbolic", "Trash")):
        sidebar.append(Gtk.ListBoxRow(child=hbox(Gtk.Image(icon_name=icon), Gtk.Label(label=lbl))))
    sidebar.select_row(sidebar.get_row_at_index(2))

    page = Adw.PreferencesPage()
    group = Adw.PreferencesGroup(title="Accounts", description="Connected online services")
    for t, sub in (("Nextcloud", "cloud.example.org"), ("Mail", "IMAP and SMTP"), ("Calendar", "CalDAV")):
        group.add(Adw.ActionRow(title=t, subtitle=sub, activatable=True))
    page.add(group)
    group2 = Adw.PreferencesGroup(title="Options")
    group2.add(Adw.SwitchRow(title="Sync", active=True))
    scale_row = Adw.ActionRow(title="Volume")
    sc = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, 0, 100, 1)
    sc.set_value(60)
    sc.set_size_request(200, -1)
    scale_row.add_suffix(sc)
    group2.add(scale_row)
    page.add(group2)

    split = Adw.OverlaySplitView(sidebar=toolbar(Gtk.ScrolledWindow(child=sidebar), "Files"),
                                 content=toolbar(page, "Online Accounts"))
    split.set_min_sidebar_width(240)
    return split


def on_activate(app):
    # Offscreen, animations (dialogs opening, toasts) do not progress
    Gtk.Settings.get_default().set_property("gtk-enable-animations", False)
    Adw.StyleManager.get_default().set_color_scheme(
        Adw.ColorScheme.FORCE_DARK if SCHEME == "dark" else Adw.ColorScheme.FORCE_LIGHT)
    win = Adw.ApplicationWindow(application=app, default_width=960, default_height=840)
    content = build_panes() if SCENE == "panes" else build()
    if SCENE == "dialog":
        # Dialogs and toasts are drawn inside the window: render the whole inside
        overlay = Adw.ToastOverlay(child=content)
        win.set_content(overlay)
        target = win.get_first_child()
    else:
        win.set_content(content)
        target = content
    # The paintable must exist before the first draw to receive its frames
    paintable = Gtk.WidgetPaintable.new(target)
    win.present()

    def show_dialog():
        # Opened after the first draw, or the capture does not see it
        toast = Adw.Toast(title="File deleted", button_label="Undo", timeout=0)
        overlay.add_toast(toast)
        dlg = Adw.AlertDialog(heading="Delete the file?",
                              body="The file will be permanently deleted.")
        dlg.add_response("cancel", "Cancel")
        dlg.add_response("delete", "Delete")
        dlg.set_response_appearance("delete", Adw.ResponseAppearance.DESTRUCTIVE)
        dlg.present(win)
        return GLib.SOURCE_REMOVE

    if SCENE == "dialog":
        GLib.timeout_add(300, show_dialog)

    def shoot():
        try:
            render(target, paintable)
        except Exception as exc:  # noqa: BLE001 — always quit, or the script hangs
            print("render failed:", exc, file=sys.stderr)
            app.exit_code = 1
        app.quit()
        return GLib.SOURCE_REMOVE

    GLib.timeout_add(1200, shoot)


app = Adw.Application(application_id="local.material.gallery")
app.exit_code = 0
app.connect("activate", on_activate)
app.run([])
sys.exit(app.exit_code)
