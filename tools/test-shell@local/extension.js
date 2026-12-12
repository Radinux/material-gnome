// Utilisé seulement par tools/apercu-shell.sh, dans un GNOME Shell sans écran et isolé :
// ouvre deux applis, puis capture l'écran entier, puis les aperçus de fenêtres du dock.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Meta from 'gi://Meta';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const OUT = GLib.getenv('APERCU_SHELL_OUT');
const APPS = (GLib.getenv('APERCU_SHELL_APPS') ?? '').split(' ').filter(Boolean);
const wait = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));

async function shoot(name) {
    const stream = Gio.File.new_for_path(`${OUT}/${name}.png`).replace(null, false, Gio.FileCreateFlags.NONE, null);
    await new Shell.Screenshot().screenshot(false, stream);
    stream.close(null);
}

// Glisse une icône du dock jusqu'à x (en petits pas, comme une vraie souris), puis lâche
async function drag(icon, toX, move, pointer, shotName = null) {
    const [ix, iy] = icon.get_transformed_position();
    const y = iy + icon.height / 2;
    move(ix + icon.width / 2, y);
    await wait(300);
    pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
    await wait(100);
    const fromX = ix + icon.width / 2;
    const steps = 20;
    for (let i = 1; i <= steps; i++) {
        move(fromX + (toX - fromX) * i / steps, y - 4);
        await wait(40);
    }
    await wait(400);
    if (shotName)
        await shoot(shotName);
    pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
    await wait(800);
}

async function testDrag(dock, move, pointer) {
    const favs = () => global.settings.get_strv('favorite-apps');
    const before = favs();
    const lines = [`favoris avant : ${before.slice(0, 5).join(' ')} …`];

    // 1. Premier favori déposé entre le 3e et le 4e
    const first = dock.icons().find(i => i.app.get_id() === before[0]);
    const third = dock.icons().find(i => i.app.get_id() === before[2]);
    const fourth = dock.icons().find(i => i.app.get_id() === before[3]);
    const [x3] = third.get_transformed_position();
    const [x4] = fourth.get_transformed_position();
    await drag(first, (x3 + third.width / 2 + x4 + fourth.width / 2) / 2, move, pointer, 'glisser');
    const after1 = favs();
    const expected1 = [before[1], before[2], before[0], ...before.slice(3)];
    lines.push(`favoris après : ${after1.slice(0, 5).join(' ')} …`);
    lines.push(`1er favori déplacé après le 3e : ${JSON.stringify(after1) === JSON.stringify(expected1)}`);

    // 2. Appli ouverte non épinglée déposée tout à gauche : épinglée en tête
    const loose = dock.icons().find(i => !after1.includes(i.app.get_id()));
    if (loose) {
        const [x0] = dock.icons()[0].get_transformed_position();
        await drag(loose, x0 - 10, move, pointer);
        const after2 = favs();
        lines.push(`${loose.app.get_id()} épinglée en tête : ${after2[0] === loose.app.get_id() && after2.length === after1.length + 1}`);
    }
    lines.push(`icônes toutes visibles après : ${dock.icons().every(i => i.visible)}`);
    lines.push(`emplacement vide retiré : ${dock._placeholder === null}`);
    const order = dock._box.get_children().map(c => c.app?.get_id()).filter(Boolean);
    lines.push(`ordre du dock = favoris : ${JSON.stringify(order.slice(0, favs().length)) === JSON.stringify(favs())}`);
    GLib.file_set_contents(`${OUT}/glisser.txt`, lines.join('\n') + '\n');
    await shoot('apres-glisser');
}

function setMaximized(win, on) {
    const flags = Meta.MaximizeFlags?.BOTH;
    if (on)
        flags !== undefined ? win.maximize(flags) : win.maximize();
    else
        flags !== undefined ? win.unmaximize(flags) : win.unmaximize();
}

// Réglages : vue d'ensemble, masquage intelligent, taille en direct, désactivation, fenêtre
async function testSettings(ext, move) {
    const settings = ext._settings;
    const dock = ext._dock;
    const lines = [];
    const primary = Main.layoutManager.primaryIndex;
    const area = () => {
        const a = Main.layoutManager.getWorkAreaForMonitor(primary);
        return `${a.y}+${a.height}`;
    };
    const before = area();
    // Menu des réglages rapides (dans la barre)
    {
        const qs = Main.panel.statusArea.quickSettings;
        // Une fenêtre derrière le menu, pour voir le flou de Blur my Shell
        const win = global.display.focus_window;
        const rect = win?.get_frame_rect();
        win?.move_frame(true, 1150, 60);
        await wait(800);
        qs.menu.open();
        await wait(1500);
        await shoot('reglages-rapides-menu');
        const bms = [];
        for (let a = qs.menu.box; a; a = a.get_parent())
            bms.push(...(a.get_style_class_name?.() ?? '').split(' ').filter(c => c.startsWith('bms-')));
        lines.push(`menu des réglages rapides ouvert : ${qs.menu.isOpen}`);
        if (bms.length)
            lines.push(`Blur my Shell sur le menu : ${bms.join(' ')}`);
        // Sous-menu ouvert : voile clair en style clair (GNOME assombrit, gris sale sur fond clair)
        if (qs.menu._dimEffect) {
            const light = St.Settings.get().color_scheme !== St.SystemColorScheme.PREFER_DARK;
            qs.menu._setDimmed(true);
            await wait(400);
            const b = qs.menu._dimEffect.brightness.red;
            await shoot('reglages-rapides-voile');
            qs.menu._setDimmed(false);
            await wait(400);
            lines.push(`réglages rapides, sous-menu ouvert : luminosité ${b} en style ${light ? 'clair' : 'sombre'} : ${light ? b > 127 : b < 127}`);
        }
        if (rect)
            win.move_frame(true, rect.x, rect.y);
        qs.menu.close();
        await wait(500);
        // Notification : bannière, puis dans la liste du menu de l'horloge
        Main.notify('Material GNOME', 'Notification de test : bannière et liste du calendrier');
        await wait(1200);
        await shoot('notification');
        await wait(6000);
        const dm = Main.panel.statusArea.dateMenu;
        dm.menu.open();
        await wait(1500);
        await shoot('calendrier');
        const find = (actor, cls) => {
            if (actor.has_style_class_name?.(cls))
                return actor;
            for (const child of actor.get_children()) {
                const found = find(child, cls);
                if (found)
                    return found;
            }
            return null;
        };
        const heading = find(dm.menu.box, 'calendar-day-heading');
        if (heading) {
            const c = heading.get_theme_node().get_background_color();
            lines.push(`jours de la semaine sans case (GNOME les marque « ${heading.get_style_pseudo_class()} ») : ${c.alpha === 0}`);
        }
        // Avec Blur my Shell : le fond du menu est le nôtre (surface_container translucide), pas son voile
        if (bms.length) {
            const c = dm.menu.box.get_theme_node().get_background_color();
            const light = St.Settings.get().color_scheme !== St.SystemColorScheme.PREFER_DARK;
            const lum = (c.red + c.green + c.blue) / 3;
            lines.push(`menu de l'horloge sur le flou : rgba(${c.red},${c.green},${c.blue},${c.alpha}) ${light ? 'clair' : 'sombre'} : ${c.alpha > 100 && c.alpha < 255 && (light ? lum > 180 : lum < 80) && !(c.red === 30 && c.green === 30 && c.blue === 33)}`);
        }
        lines.push(`menu de l'horloge ouvert : ${dm.menu.isOpen}`);
        // Fenêtre de dialogue : notre surface, lisible (pas le voile sombre de Blur my Shell en clair)
        {
            const dmWasOpen = dm.menu.isOpen;
            dm.menu.close();
            await wait(400);
            const dialog = new ModalDialog.ModalDialog();
            dialog.contentLayout.add_child(new St.Label({text: 'Fermer la session de test', style_class: 'headline'}));
            dialog.addButton({label: 'Annuler', action: () => dialog.close(), key: Clutter.KEY_Escape});
            dialog.open();
            await wait(800);
            const box = dialog.dialogLayout._dialog ?? dialog.dialogLayout;
            const c = box.get_theme_node().get_background_color();
            const t = box.get_theme_node().get_foreground_color();
            await shoot('dialogue');
            dialog.close();
            await wait(500);
            const lum = x => (x.red + x.green + x.blue) / 3;
            lines.push(`fenêtre de dialogue : fond rgba(${c.red},${c.green},${c.blue},${c.alpha}), texte contrasté : ${Math.abs(lum(c) - lum(t)) > 100 && !(c.red === 30 && c.green === 30 && c.blue === 33)}`);
            if (dmWasOpen)
                dm.menu.open();
            await wait(300);
        }
        dm.menu.close();
        await wait(500);
        // Menu contextuel d'une appli du dock
        const appIcon = dock.icons()[0];
        appIcon.popupMenu();
        await wait(1000);
        await shoot('menu');
        const menuBox = appIcon._menu?.box;
        const mc = menuBox?.get_theme_node().get_background_color();
        const blurred = Main.extensionManager.lookup('blur-my-shell@aunetx')?.state === 1;
        lines.push(`menu contextuel ouvert, fond ${blurred ? 'translucide (Blur my Shell)' : 'opaque'} : ${Boolean(appIcon._menu?.isOpen) && (blurred ? mc?.alpha < 255 : mc?.alpha === 255)}`);
        appIcon._menu?.close();
        await wait(500);
        // OSD du volume, puis sélecteur d'espaces de travail
        Main.osdWindowManager.showAll(new Gio.ThemedIcon({name: 'audio-volume-medium-symbolic'}), null, 0.6, 1);
        await wait(800);
        await shoot('osd');
        const osd = Main.osdWindowManager._osdWindows?.[0]?._hbox;
        lines.push(`OSD en pilule (rayon ${osd?.get_theme_node().get_border_radius(0)} px) : ${osd?.get_theme_node().get_border_radius(0) >= osd?.height / 2 - 1}`);
        const [, osdY] = osd.get_transformed_position();
        const [, dockY] = dock.bar.get_transformed_position();
        lines.push(`OSD au-dessus du dock (bas ${Math.round(osdY + osd.height)}, dock ${Math.round(dockY)}) : ${osdY + osd.height <= dockY}`);
        await wait(2500);
        const ws = new (await import('resource:///org/gnome/shell/ui/workspaceSwitcherPopup.js')).WorkspaceSwitcherPopup();
        ws.display(0);
        await wait(250);
        await shoot('espaces');
        const wsBox = ws.get_first_child()?._list;
        if (wsBox) {
            const [, wsY] = wsBox.get_transformed_position();
            lines.push(`sélecteur d'espaces au-dessus du dock : ${wsY + wsBox.height <= dockY}`);
        }
        ws.destroy();
    }
    Main.overview.show();
    await wait(1500);
    lines.push(`vue d'ensemble : dock caché : ${!dock.actor.visible}`);
    lines.push(`vue d'ensemble : place réservée inchangée (${before} → ${area()}) : ${area() === before}`);
    await shoot('vue-ensemble');
    Main.overview.hide();
    await wait(1500);
    lines.push(`retour au bureau : dock visible : ${dock.actor.visible}`);

    // Barre du haut (panel.js) : collée au bord quand une fenêtre est maximisée
    {
        const w = global.display.focus_window;
        setMaximized(w, true);
        await wait(1000);
        const attached = Main.panel.has_style_class_name('material-attached');
        settings.set_boolean('panel-attach-maximized', false);
        await wait(300);
        const off = !Main.panel.has_style_class_name('material-attached');
        settings.reset('panel-attach-maximized');
        setMaximized(w, false);
        await wait(1000);
        lines.push(`barre du haut : collée avec une fenêtre maximisée : ${attached}, réglage coupé : décollée : ${off}, fenêtre restaurée : décollée : ${!Main.panel.has_style_class_name('material-attached')}`);
    }

    // Marge des icônes du dock
    {
        const icon = dock.icons()[0];
        const w6 = Math.round(icon.width);
        settings.set_int('dock-icon-padding', 2);
        await wait(600);
        const w2 = Math.round(icon.width);
        settings.reset('dock-icon-padding');
        await wait(600);
        lines.push(`marge des icônes 6 → 2 : case ${w6} → ${w2} px : ${w6 === 60 && w2 === 52}`);
    }

    // Position de l'icône de chaque fenêtre (icon geometry) = son icône du dock :
    // c'est là que plongent la réduction de GNOME et Compiz alike magic lamp
    const geometryMatches = () => dock.icons().filter(i => i.app.get_windows().length).every(i => {
        const [x, y] = i.get_transformed_position();
        const [w, h] = i.get_transformed_size();
        return i.app.get_windows().every(win => {
            const [ok, r] = win.get_icon_geometry();
            return ok && Math.abs(r.x - x) <= 1 && Math.abs(r.y - (y - dock.bar.translation_y)) <= 1 &&
                Math.abs(r.width - w) <= 1 && Math.abs(r.height - h) <= 1;
        });
    });
    {
        const [ok, r] = global.display.focus_window.get_icon_geometry();
        lines.push(`réduction vers l'icône du dock (${ok ? `${r.x},${r.y} ${r.width}×${r.height}` : 'aucune'}) : ${ok && geometryMatches()}`);
    }

    // Compiz alike magic lamp : la réduction arrive au milieu de l'icône du dock, pas au bord de l'écran
    if (Main.extensionManager.lookup('compiz-alike-magic-lamp-effect@hermes83.github.com')?.state === 1) {
        const w = global.display.focus_window;
        const actor = w.get_compositor_private();
        const [, r] = w.get_icon_geometry();
        const arrival = name => {
            const e = actor.get_effect(name);
            return e ? Math.round(e.iconMonitor.y + e.iconMonitor.height - e.icon.height) : null;
        };
        const center = Math.round(r.y + r.height / 2);
        w.minimize();
        await wait(60);
        const down = arrival('minimize-magic-lamp-effect');
        await wait(2000);
        const minimized = w.minimized;
        w.unminimize();
        await wait(60);
        const up = arrival('unminimize-magic-lamp-effect');
        await wait(2000);
        w.activate(global.get_current_time());
        await wait(500);
        lines.push(`magic lamp : réduction vers ${down} (milieu de l'icône ${center}, bord de l'écran ${global.stage.height}) : ${down === center && minimized}`);
        lines.push(`magic lamp : retour depuis ${up}, fenêtre revenue : ${up === center && !w.minimized}`);
    }

    move(800, 300);
    settings.set_string('dock-autohide', 'intellihide');
    await wait(800);
    lines.push(`masquage intelligent, rien dessus : dock visible : ${dock.actor.visible}`);
    const win = global.display.focus_window;
    setMaximized(win, true);
    await wait(1500);
    lines.push(`fenêtre maximisée : dock caché : ${!dock.actor.visible}`);
    lines.push(`dock caché : la réduction vise toujours l'icône (dock sorti) : ${geometryMatches()}`);
    await shoot('masque');
    move(800, global.stage.height - 1);
    await wait(800);
    lines.push(`pointeur en bas de l'écran : dock revenu : ${dock.actor.visible}`);
    await shoot('revele');
    move(800, 300);
    await wait(1200);
    lines.push(`pointeur reparti : dock recaché : ${!dock.actor.visible}`);
    setMaximized(win, false);
    await wait(1200);
    lines.push(`fenêtre restaurée : dock revenu : ${dock.actor.visible}`);
    // Dock visible dans la vue d'ensemble avec masquage automatique (pas de place réservée) :
    // la vue d'ensemble doit s'arrêter au-dessus du dock
    settings.set_boolean('dock-show-in-overview', true);
    await wait(300);
    Main.overview.show();
    await wait(1500);
    {
        const ws = Main.overview._overview.controls._workspacesDisplay;
        const [, wsY] = ws.get_transformed_position();
        const [, dockY] = dock.bar.get_transformed_position();
        lines.push(`vue d'ensemble + masquage : dock visible : ${dock.actor.visible}`);
        lines.push(`vue d'ensemble + masquage : bureaux au-dessus du dock (bas ${Math.round(wsY + ws.height)} ≤ ${Math.round(dockY)}) : ${wsY + ws.height <= dockY}`);
        await shoot('vue-ensemble-dock');
    }
    Main.overview.hide();
    await wait(1500);
    settings.set_boolean('dock-show-in-overview', false);
    settings.set_string('dock-autohide', 'never');
    await wait(800);

    const height = dock.actor.height;
    settings.set_int('dock-icon-size', 64);
    await wait(800);
    lines.push(`taille 64 : icônes ${dock.icons()[0].icon.iconSize} px, dock ${height} → ${dock.actor.height} px`);
    settings.set_int('dock-icon-size', 48);
    await wait(800);
    lines.push(`taille 48 : dock ${dock.actor.height} px`);

    // Réglages rapides dans le dock, indicateur des bureaux à leur place
    const qs = Main.panel.statusArea.quickSettings;
    const act = Main.panel.statusArea.activities;
    settings.set_boolean('dock-quick-settings', true);
    await wait(800);
    lines.push(`réglages rapides dans le dock : ${dock.bar.contains(qs.container)}`);
    lines.push(`indicateur des bureaux dans l'îlot droit, visible : ${act.container.get_parent() === Main.panel._rightBox && act.visible}`);
    {
        const chip = () => Math.round(qs.get_transformed_size()[1]);
        const h48 = chip();
        settings.set_int('dock-icon-size', 64);
        await wait(800);
        const h64 = chip();
        await shoot('reglages-rapides-64');
        settings.set_int('dock-icon-size', 48);
        await wait(800);
        lines.push(`pastille des réglages rapides à la taille du dock : ${h48} px (icônes 48) → ${h64} px (icônes 64) : ${h48 === 60 && h64 === 76}`);
    }
    qs.menu.open();
    await wait(800);
    {
        const [, menuY] = qs.menu.box.get_transformed_position();
        const [, menuH] = qs.menu.box.get_transformed_size();
        const [, barY] = dock.bar.get_transformed_position();
        const bottom = menuY + menuH;
        lines.push(`menu ouvert au-dessus du dock (bas ${Math.round(bottom)} ≤ ${Math.round(barY)}) : ${qs.menu.isOpen && menuH > 0 && bottom <= barY}`);
    }
    await shoot('reglages-rapides');
    qs.menu.close();
    await wait(600);
    settings.set_string('dock-autohide', 'always');
    move(800, 300);
    await wait(1500);
    const wasHidden = !dock.actor.visible;
    Main.panel.toggleQuickSettings();
    await wait(800);
    lines.push(`Super+S, dock caché avant (${wasHidden}) : dock revenu et menu ouvert : ${dock.actor.visible && qs.menu.isOpen}`);
    qs.menu.close();
    await wait(1500);
    lines.push(`menu fermé : dock recaché : ${!dock.actor.visible}`);
    settings.set_string('dock-autohide', 'never');
    await wait(800);
    settings.set_boolean('dock-quick-settings', false);
    await wait(800);
    lines.push(`mode retiré : réglages rapides dans l'îlot droit : ${qs.container.get_parent() === Main.panel._rightBox}, bureaux à gauche : ${act.container.get_parent() === Main.panel._leftBox}`);
    settings.set_boolean('dock-quick-settings', true);
    await wait(800);

    settings.set_boolean('dock-enabled', false);
    await wait(600);
    lines.push(`dock désactivé : retiré : ${ext._dock === null}`);
    lines.push(`dock désactivé en mode réglages rapides : bouton rendu à la barre : ${qs.container.get_parent() === Main.panel._rightBox}`);
    settings.set_boolean('dock-enabled', true);
    await wait(1000);
    lines.push(`dock réactivé : ${ext._dock !== null && ext._dock.actor.visible}`);
    lines.push(`dock réactivé : réglages rapides de nouveau dans le dock : ${ext._dock?.bar.contains(qs.container)}`);
    settings.set_boolean('dock-quick-settings', false);
    await wait(600);
    // Rayon et marge du dock
    {
        const d = ext._dock;
        const h = d.actor.height;
        settings.set_int('dock-radius', 16);
        settings.set_int('dock-padding', 10);
        await wait(800);
        lines.push(`dock rayon 16, marge 10 : style « ${d.bar.get_style()} », hauteur ${h} → ${d.actor.height} px`);
        await shoot('dock-rayon');
        settings.reset('dock-radius');
        settings.reset('dock-padding');
        await wait(500);
    }

    // Alt+Tab au clavier (clavier virtuel) : Alt maintenu, Tab, puis Alt relâché
    {
        const seat = global.stage.context.get_backend().get_default_seat();
        const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const key = (keyval, pressed) => keyboard.notify_keyval(GLib.get_monotonic_time(), keyval,
            pressed ? Clutter.KeyState.PRESSED : Clutter.KeyState.RELEASED);
        const before = global.display.focus_window;
        key(Clutter.KEY_Alt_L, true);
        await wait(100);
        key(Clutter.KEY_Tab, true);
        key(Clutter.KEY_Tab, false);
        await wait(800);
        const list = Main.uiGroup.get_children().map(c => c._switcherList).find(Boolean);
        lines.push(`Alt+Tab : sélecteur Material ouvert : ${Boolean(list?.has_style_class_name('material-switcher'))}, ${list?.icons.length} fenêtres, style « ${list?.get_style()} »`);
        await shoot('alttab');
        key(Clutter.KEY_Alt_L, false);
        await wait(800);
        const after = global.display.focus_window;
        lines.push(`Alt relâché : autre fenêtre au premier plan : ${after !== before} (${before?.get_title()} → ${after?.get_title()})`);
        settings.set_boolean('alttab-enabled', false);
        await wait(300);
        key(Clutter.KEY_Alt_L, true);
        await wait(100);
        key(Clutter.KEY_Tab, true);
        key(Clutter.KEY_Tab, false);
        await wait(800);
        const gnome = Main.uiGroup.get_children().map(c => c._switcherList).find(Boolean);
        lines.push(`Alt+Tab désactivé dans les réglages : sélecteur de GNOME : ${Boolean(gnome) && !gnome.has_style_class_name('material-switcher')}`);
        key(Clutter.KEY_Alt_L, false);
        await wait(600);
        settings.set_boolean('alttab-enabled', true);
    }
    // Thème du shell lié à l'extension (sans User Themes dans ce shell de test)
    {
        const St = (await import('gi://St')).default;
        const sheet = () => St.ThemeContext.get_for_stage(global.stage).get_theme()?.application_stylesheet?.get_path() ?? null;
        const material = p => Boolean(p?.includes('/Material-You/gnome-shell/gnome-shell'));
        lines.push(`thème Material You chargé par l'extension : ${material(sheet())}`);
        // Variante claire ou sombre selon le style, changée tout de suite comme le thème de GNOME
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        const scheme = iface.get_string('color-scheme');
        const islandColor = () => {
            const c = Main.panel._leftBox.get_theme_node().get_background_color();
            return (c.red + c.green + c.blue) / 3;
        };
        // Recharger le thème restyle tout le shell : une fois par changement de style, et pas du tout
        // quand matugen réécrit les feuilles à l'identique
        const ctx = St.ThemeContext.get_for_stage(global.stage);
        let reloads = 0;
        const counter = ctx.connect('changed', () => reloads++);
        const dir = Gio.File.new_for_path(`${GLib.get_home_dir()}/.themes/Material-You/gnome-shell`);
        for (const name of ['gnome-shell-light.css', 'gnome-shell-dark.css', 'gnome-shell.css']) {
            const f = dir.get_child(name);
            if (f.query_exists(null))
                f.replace_contents(f.load_contents(null)[1], null, false, Gio.FileCreateFlags.NONE, null);
        }
        await wait(1500);
        const rewriteReloads = reloads;
        reloads = 0;
        iface.set_string('color-scheme', 'prefer-dark');
        await wait(1000);
        const switchReloads = reloads;
        ctx.disconnect(counter);
        lines.push(`feuilles réécrites à l'identique : ${rewriteReloads} rechargement : ${rewriteReloads === 0}`);
        lines.push(`changement de style : ${switchReloads} rechargement : ${switchReloads === 1}`);
        const darkSheet = sheet(), darkIsland = islandColor();
        await shoot('style-sombre');
        iface.set_string('color-scheme', 'default');
        await wait(1000);
        const lightSheet = sheet(), lightIsland = islandColor();
        await shoot('style-clair');
        iface.set_string('color-scheme', scheme);
        await wait(1000);
        lines.push(`style sombre : ${darkSheet?.split('/').pop()}, îlots foncés (${Math.round(darkIsland)}) : ${Boolean(darkSheet?.endsWith('-dark.css')) && darkIsland < 80}`);
        lines.push(`style clair : ${lightSheet?.split('/').pop()}, îlots clairs (${Math.round(lightIsland)}) : ${Boolean(lightSheet?.endsWith('-light.css')) && lightIsland > 180}`);
        Main.setThemeStylesheet(null);
        Main.loadTheme();
        await wait(1000);
        lines.push(`thème du shell rechargé par autre chose : Material You remis : ${material(sheet())}`);
        const uuid = 'material-gnome@radinux.local';
        Main.extensionManager.disableExtension(uuid);
        await wait(1000);
        lines.push(`extension désactivée : thème par défaut de GNOME (${sheet()}) : ${sheet() === null}`);
        await shoot('theme-defaut');
        Main.extensionManager.enableExtension(uuid);
        await wait(1500);
        lines.push(`extension réactivée : Material You revenu : ${material(sheet())}`);
    }
    GLib.file_set_contents(`${OUT}/reglages.txt`, lines.join('\n') + '\n');

    GLib.spawn_command_line_async('gnome-extensions prefs material-gnome@radinux.local');
    await wait(6000);
    await shoot('reglages');
}

async function run() {
    try {
        // Pointeur virtuel. Le mouvement absolu se perd sans écran, et les grands sauts hors de
        // l'écran sont ignorés : on se déplace en relatif depuis la position actuelle.
        const seat = global.stage.context.get_backend().get_default_seat();
        const pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        const move = (x, y) => {
            const [px, py] = global.get_pointer();
            pointer.notify_relative_motion(GLib.get_monotonic_time(), x - px, y - py);
        };
        // Le pointeur démarre en 0,0, sur le coin actif qui ouvre la vue d'ensemble
        await wait(1000);
        move(800, 500);
        await wait(1000);
        Main.overview.hide();
        await wait(1000);
        for (const id of APPS)
            Shell.AppSystem.get_default().lookup_app(id)?.activate();
        await wait(5000);
        await shoot('bureau');
        const dock = Main.extensionManager.lookup('material-gnome@radinux.local')?.stateObj?._dock;
        const icon = dock?.icons().find(i => i.app.get_id() === APPS[0]);
        if (icon) {
            const [ix, iy] = icon.get_transformed_position();
            const [iw, ih] = icon.get_transformed_size();
            move(ix + iw / 2, iy + ih / 2);
            await wait(800);
            await shoot('apercus');
            const box = dock.previews.actor;
            const [, by] = box.get_transformed_position();
            const opened = box.visible;
            move(ix + iw / 2, by + 30);
            await wait(600);
            const stillOpen = box.visible;
            move(100, 400);
            await wait(600);
            GLib.file_set_contents(`${OUT}/survol.txt`,
                `bulle ouverte au survol de l'icône : ${opened}\n` +
                `bulle encore ouverte en passant dessus : ${stillOpen}\n` +
                `bulle fermée après avoir quitté : ${!box.visible}\n`);
            dock.previews.close();
        }
        // Titre long (Éditeur de texte) : la bulle garde la largeur de la miniature
        const editor = dock?.icons().find(i => i.app.get_id() === APPS[1]);
        if (editor) {
            dock.previews._open(editor);
            await wait(800);
            await shoot('apercu-titre-long');
            const item = dock.previews.actor.get_first_child();
            const thumb = item.get_child().get_last_child();
            const title = item.get_child().get_first_child().get_first_child();
            GLib.file_set_contents(`${OUT}/survol.txt`, GLib.file_get_contents(`${OUT}/survol.txt`)[1].toString() +
                `titre long « ${title.text} » : aperçu ${Math.round(item.width)} px pour une miniature de ${Math.round(thumb.width)} px : ${item.width <= thumb.width + 40}\n`);
            dock.previews.close();
        }
        const noWin = dock?.icons().find(i => i.app.state === Shell.AppState.STOPPED);
        if (noWin) {
            dock.previews._open(noWin);
            await wait(800);
            await shoot('nom');
            dock.previews.close();
        }
        if (dock) {
            dock._launcher.emit('clicked', 1);
            await wait(1500);
            await shoot('grille');
            const apps = Main.overview.visible && Main.overview.dash.showAppsButton.checked;
            dock._launcher.emit('clicked', 1);
            await wait(1500);
            GLib.file_set_contents(`${OUT}/lanceur.txt`,
                `grille ouverte par le lanceur : ${apps}\nrefermée au 2e clic : ${!Main.overview.visible}\n`);
        }
        if (dock)
            await testDrag(dock, move, pointer);
        const ext = Main.extensionManager.lookup('material-gnome@radinux.local')?.stateObj;
        if (ext?._dock)
            await testSettings(ext, move);
    } catch (e) {
        console.error(`[test-shell] ${e}\n${e.stack}`);
    }
    GLib.file_set_contents(`${OUT}/fini`, 'ok');
}

export default class TestShell extends Extension {
    enable() {
        if (Main.layoutManager._startingUp)
            Main.layoutManager.connect('startup-complete', () => run());
        else
            run();
    }

    disable() {}
}
