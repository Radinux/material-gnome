#!/usr/bin/env python3
"""Galerie de widgets libadwaita rendue hors écran dans un PNG.

Usage : galerie-gtk4.py <light|dark> <sortie.png> [widgets|dialogue|volets]
Lancé par apercu-gtk4.sh (backend broadway, gtk.css de test via XDG_CONFIG_HOME).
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
    view.add_css_class("background")  # fond de fenêtre dans le rendu

    # Barre de titre : boutons plats, bouton bascule actif, sélecteur de vues
    hb = Adw.HeaderBar()
    hb.pack_start(button(icon="list-add-symbolic"))
    hb.pack_start(button(icon="system-search-symbolic", checked=True))
    stack = Adw.ViewStack()
    for name, title, icon in (("a", "Musique", "folder-music-symbolic"),
                              ("b", "Images", "folder-pictures-symbolic"),
                              ("c", "Vidéos", "folder-videos-symbolic")):
        stack.add_titled_with_icon(Gtk.Box(), name, title, icon)
    switcher = Adw.ViewSwitcher(stack=stack, policy=Adw.ViewSwitcherPolicy.WIDE)
    hb.set_title_widget(switcher)
    menu = Gtk.MenuButton(icon_name="open-menu-symbolic")
    hb.pack_end(menu)
    view.add_top_bar(hb)

    tabview = Adw.TabView()
    for t in ("Document 1", "Notes", "Brouillon"):
        page = tabview.append(Gtk.Box())
        page.set_title(t)
    tabview.set_selected_page(tabview.get_nth_page(1))
    view.add_top_bar(Adw.TabBar(view=tabview, autohide=False))

    cols = Gtk.Box(spacing=24, margin_top=18, margin_bottom=18, margin_start=18, margin_end=18)

    # Colonne 1 : boutons, contrôles
    c1 = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12, width_request=420)
    c1.append(section("Boutons"))
    c1.append(hbox(button("Normal"), button("Valider", classes=["suggested-action"]),
                   button("Supprimer", classes=["destructive-action"])))
    c1.append(hbox(button("Plat", classes=["flat"]), button("Pilule", classes=["pill"]),
                   button(icon="edit-copy-symbolic", classes=["circular"]),
                   button("Actif", checked=True), button("Inactif", sensitive=False)))
    linked = hbox(button("Jour"), button("Semaine", checked=True), button("Mois"), spacing=0)
    linked.add_css_class("linked")
    split = Adw.SplitButton(label="Ouvrir")
    c1.append(hbox(linked, split))
    tg = Adw.ToggleGroup()
    for name, lbl in (("list", "Liste"), ("grid", "Grille"), ("cols", "Colonnes")):
        tg.add(Adw.Toggle(name=name, label=lbl))
    tg.set_active_name("grid")
    c1.append(hbox(tg, Gtk.DropDown.new_from_strings(["Français", "English"])))

    c1.append(section("Interrupteurs, cases, boutons radio"))
    s_off, s_on, s_dis = Gtk.Switch(), Gtk.Switch(active=True), Gtk.Switch(active=True, sensitive=False)
    for s in (s_off, s_on, s_dis):
        s.set_valign(Gtk.Align.CENTER)
    c1.append(hbox(s_off, s_on, s_dis,
                   check(False, label="Case"), check(True, label="Cochée"),
                   check(False, inconsistent=True, label="Mixte")))
    r1 = check(True, label="Radio A")
    c1.append(hbox(r1, check(False, group=r1, label="Radio B")))

    # États forcés (pas de pointeur hors écran) : survol puis appui
    c1.append(section("Survol / appui"))
    hover, press = Gtk.StateFlags.PRELIGHT, Gtk.StateFlags.PRELIGHT | Gtk.StateFlags.ACTIVE
    forced = [(Gtk.Switch(valign=Gtk.Align.CENTER), hover),
              (Gtk.Switch(active=True, valign=Gtk.Align.CENTER), hover),
              (Gtk.Switch(active=True, valign=Gtk.Align.CENTER), press),
              (check(False), hover), (check(True), hover),
              (button("Survol"), hover), (button("Actif", checked=True), hover)]
    for w, flags in forced:
        w.set_state_flags(flags, False)
        # les cases dessinent leur état sur le nœud check, enfant du widget
        child = w.get_first_child()
        if isinstance(w, Gtk.CheckButton) and child is not None:
            child.set_state_flags(flags, False)
    c1.append(hbox(*[w for w, _ in forced]))

    c1.append(section("Curseur et progression"))
    scale = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, 0, 100, 1)
    scale.set_value(40)
    scale.set_hexpand(True)
    c1.append(scale)
    pb = Gtk.ProgressBar(fraction=0.65)
    c1.append(pb)

    c1.append(section("Champs de saisie"))
    e1 = Gtk.Entry(placeholder_text="Nom du fichier")
    e2 = Gtk.Entry(text="Texte saisi")
    c1.append(hbox(e1, e2))
    search = Gtk.SearchEntry(placeholder_text="Rechercher")
    spin = Gtk.SpinButton.new_with_range(0, 100, 1)
    spin.set_value(12)
    c1.append(hbox(search, spin))

    # Colonne 2 : listes de préférences, barre latérale
    c2 = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12, width_request=420)
    group = Adw.PreferencesGroup(title="Préférences")
    r = Adw.SwitchRow(title="Mode sombre", subtitle="Suit le réglage du système", active=True)
    group.add(r)
    group.add(Adw.ActionRow(title="Rangée activable", activatable=True,
                            subtitle="Avec une flèche"))
    group.add(Adw.ComboRow(title="Taille", model=Gtk.StringList.new(["Petite", "Moyenne", "Grande"])))
    group.add(Adw.EntryRow(title="Nom"))
    group.add(Adw.SpinRow.new_with_range(0, 10, 1))
    exp = Adw.ExpanderRow(title="Avancé", subtitle="Rangée dépliable", expanded=True)
    exp.add_row(Adw.ActionRow(title="Option cachée"))
    exp.add_row(Adw.SwitchRow(title="Autre option"))
    group.add(exp)
    c2.append(group)
    group2 = Adw.PreferencesGroup()
    group2.add(Adw.ButtonRow(title="Appliquer", start_icon_name="emblem-ok-symbolic"))
    c2.append(group2)

    sidebar = Gtk.ListBox()
    sidebar.add_css_class("navigation-sidebar")
    for icon, lbl in (("user-home-symbolic", "Dossier personnel"),
                      ("folder-download-symbolic", "Téléchargements"),
                      ("user-trash-symbolic", "Corbeille")):
        row = Gtk.ListBoxRow(child=hbox(Gtk.Image(icon_name=icon), Gtk.Label(label=lbl)))
        sidebar.append(row)
    sidebar.select_row(sidebar.get_row_at_index(1))
    c2.append(section("Barre latérale"))
    c2.append(sidebar)

    # Vignettes Par défaut / Sombre de Paramètres → Apparence, avec la feuille de style de
    # Paramètres (priorité appli, sous le thème) : l'anneau de sélection doit épouser la vignette
    settings_css = Gtk.CssProvider()
    settings_css.load_from_string("""
        .background-preview-button { background: none; border-radius: 9px; padding: 3px;
                                     box-shadow: none; outline: none; }
        .background-preview-button:checked { box-shadow: 0 0 0 3px var(--accent-bg-color); }
        .apercu-vignette { border-radius: 6px; min-width: 120px; min-height: 75px;
                           background: linear-gradient(135deg, #a7b4ff, #e7a3d3); }
    """)
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), settings_css,
                                              Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
    previews = []
    for active in (False, True):
        thumb = Gtk.Box()
        thumb.add_css_class("apercu-vignette")
        toggle = Gtk.ToggleButton(child=thumb, active=active)
        toggle.add_css_class("background-preview-button")
        if previews:
            toggle.set_group(previews[0])
        previews.append(toggle)
    c2.append(section("Vignettes (Paramètres → Apparence)"))
    c2.append(hbox(*previews, spacing=24))

    card = Gtk.Label(label="Carte (.card)", margin_top=24, margin_bottom=24)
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
        raise RuntimeError("rien à dessiner (%dx%d, mappé=%s)" % (w, h, widget.get_mapped()))
    renderer = Gsk.CairoRenderer()
    renderer.realize_for_display(widget.get_display())
    tex = renderer.render_texture(node, None)
    renderer.unrealize()
    tex.save_to_png(OUT)


def build_panes():
    """Vue partagée façon Fichiers : barre latérale + contenu, chacun dans un AdwToolbarView."""
    def toolbar(child, title):
        tv = Adw.ToolbarView()
        hb = Adw.HeaderBar(title_widget=Adw.WindowTitle(title=title))
        tv.add_top_bar(hb)
        tv.set_content(child)
        return tv

    sidebar = Gtk.ListBox()
    sidebar.add_css_class("navigation-sidebar")
    for icon, lbl in (("document-open-recent-symbolic", "Récents"), ("starred-symbolic", "Favoris"),
                      ("user-home-symbolic", "Dossier personnel"), ("folder-documents-symbolic", "Documents"),
                      ("folder-download-symbolic", "Téléchargements"), ("folder-music-symbolic", "Musique"),
                      ("user-trash-symbolic", "Corbeille")):
        sidebar.append(Gtk.ListBoxRow(child=hbox(Gtk.Image(icon_name=icon), Gtk.Label(label=lbl))))
    sidebar.select_row(sidebar.get_row_at_index(2))

    page = Adw.PreferencesPage()
    group = Adw.PreferencesGroup(title="Comptes", description="Services en ligne connectés")
    for t, sub in (("Nextcloud", "nuage.exemple.fr"), ("Courriel", "IMAP et SMTP"), ("Agenda", "CalDAV")):
        group.add(Adw.ActionRow(title=t, subtitle=sub, activatable=True))
    page.add(group)
    group2 = Adw.PreferencesGroup(title="Options")
    group2.add(Adw.SwitchRow(title="Synchroniser", active=True))
    scale_row = Adw.ActionRow(title="Volume")
    sc = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, 0, 100, 1)
    sc.set_value(60)
    sc.set_size_request(200, -1)
    scale_row.add_suffix(sc)
    group2.add(scale_row)
    page.add(group2)

    split = Adw.OverlaySplitView(sidebar=toolbar(Gtk.ScrolledWindow(child=sidebar), "Fichiers"),
                                 content=toolbar(page, "Comptes en ligne"))
    split.set_min_sidebar_width(240)
    return split


def on_activate(app):
    # Hors écran, les animations (ouverture des dialogues, toasts) ne progressent pas
    Gtk.Settings.get_default().set_property("gtk-enable-animations", False)
    Adw.StyleManager.get_default().set_color_scheme(
        Adw.ColorScheme.FORCE_DARK if SCHEME == "dark" else Adw.ColorScheme.FORCE_LIGHT)
    win = Adw.ApplicationWindow(application=app, default_width=960, default_height=840)
    content = build_panes() if SCENE == "volets" else build()
    if SCENE == "dialogue":
        # Dialogues et toasts sont dessinés dans la fenêtre : on rend tout l'intérieur
        overlay = Adw.ToastOverlay(child=content)
        win.set_content(overlay)
        target = win.get_first_child()
    else:
        win.set_content(content)
        target = content
    # Le paintable doit exister avant le premier dessin pour en recevoir les images
    paintable = Gtk.WidgetPaintable.new(target)
    win.present()

    def show_dialog():
        # Ouvert après le premier dessin, sinon la capture ne le voit pas
        toast = Adw.Toast(title="Fichier supprimé", button_label="Annuler", timeout=0)
        overlay.add_toast(toast)
        dlg = Adw.AlertDialog(heading="Supprimer le fichier ?",
                              body="Le fichier sera supprimé définitivement.")
        dlg.add_response("cancel", "Annuler")
        dlg.add_response("delete", "Supprimer")
        dlg.set_response_appearance("delete", Adw.ResponseAppearance.DESTRUCTIVE)
        dlg.present(win)
        return GLib.SOURCE_REMOVE

    if SCENE == "dialogue":
        GLib.timeout_add(300, show_dialog)

    def shoot():
        try:
            render(target, paintable)
        except Exception as exc:  # noqa: BLE001 — toujours quitter, sinon le script reste bloqué
            print("rendu impossible :", exc, file=sys.stderr)
            app.exit_code = 1
        app.quit()
        return GLib.SOURCE_REMOVE

    GLib.timeout_add(1200, shoot)


app = Adw.Application(application_id="local.material.galerie")
app.exit_code = 0
app.connect("activate", on_activate)
app.run([])
sys.exit(app.exit_code)
