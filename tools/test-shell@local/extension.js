// Only used by tools/preview-shell.sh, in an isolated headless GNOME Shell: opens two apps,
// runs the Material GNOME checks (one ": true" per passed check in *.txt) and takes screenshots.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Meta from 'gi://Meta';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const OUT = GLib.getenv('PREVIEW_SHELL_OUT');
const APPS = (GLib.getenv('PREVIEW_SHELL_APPS') ?? '').split(' ').filter(Boolean);
const wait = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));

async function shoot(name) {
    const stream = Gio.File.new_for_path(`${OUT}/${name}.png`).replace(null, false, Gio.FileCreateFlags.NONE, null);
    await new Shell.Screenshot().screenshot(false, stream);
    stream.close(null);
}

// Drags a dock icon to x (in small steps, like a real mouse), then drops it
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
    const lines = [`favorites before: ${before.slice(0, 5).join(' ')} …`];

    // 1. First favorite dropped between the 3rd and the 4th
    const first = dock.icons().find(i => i.app.get_id() === before[0]);
    const third = dock.icons().find(i => i.app.get_id() === before[2]);
    const fourth = dock.icons().find(i => i.app.get_id() === before[3]);
    const [x3] = third.get_transformed_position();
    const [x4] = fourth.get_transformed_position();
    await drag(first, (x3 + third.width / 2 + x4 + fourth.width / 2) / 2, move, pointer, 'glisser');
    const after1 = favs();
    const expected1 = [before[1], before[2], before[0], ...before.slice(3)];
    lines.push(`favorites after: ${after1.slice(0, 5).join(' ')} …`);
    lines.push(`1st favorite moved after the 3rd: ${JSON.stringify(after1) === JSON.stringify(expected1)}`);

    // 2. Running unpinned app dropped on the far left: pinned first
    const loose = dock.icons().find(i => !after1.includes(i.app.get_id()));
    if (loose) {
        const [x0] = dock.icons()[0].get_transformed_position();
        await drag(loose, x0 - 10, move, pointer);
        const after2 = favs();
        lines.push(`${loose.app.get_id()} pinned first: ${after2[0] === loose.app.get_id() && after2.length === after1.length + 1}`);
    }
    lines.push(`all icons visible afterwards: ${dock.icons().every(i => i.visible)}`);
    lines.push(`empty slot removed: ${dock._placeholder === null}`);
    const order = dock._box.get_children().map(c => c.app?.get_id()).filter(Boolean);
    lines.push(`dock order = favorites: ${JSON.stringify(order.slice(0, favs().length)) === JSON.stringify(favs())}`);
    GLib.file_set_contents(`${OUT}/drag.txt`, lines.join('\n') + '\n');
    await shoot('after-drag');
}

function setMaximized(win, on) {
    const flags = Meta.MaximizeFlags?.BOTH;
    if (on)
        flags !== undefined ? win.maximize(flags) : win.maximize();
    else
        flags !== undefined ? win.unmaximize(flags) : win.unmaximize();
}

// Settings: overview, intellihide, live size, disabling, windows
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
    // Quick settings menu (in the bar)
    {
        const qs = Main.panel.statusArea.quickSettings;
        // A window behind the menu, to see the Blur my Shell blur
        const win = global.display.focus_window;
        const rect = win?.get_frame_rect();
        win?.move_frame(true, 1150, 60);
        await wait(800);
        qs.menu.open();
        await wait(1500);
        await shoot('quick-settings-menu');
        const bms = [];
        for (let a = qs.menu.box; a; a = a.get_parent())
            bms.push(...(a.get_style_class_name?.() ?? '').split(' ').filter(c => c.startsWith('bms-')));
        lines.push(`quick settings menu open: ${qs.menu.isOpen}`);
        if (bms.length)
            lines.push(`Blur my Shell on the menu: ${bms.join(' ')}`);
        // Submenu open: light veil in the light style (GNOME darkens, dirty grey on light)
        if (qs.menu._dimEffect) {
            const light = St.Settings.get().color_scheme !== St.SystemColorScheme.PREFER_DARK;
            qs.menu._setDimmed(true);
            await wait(400);
            const b = qs.menu._dimEffect.brightness.red;
            await shoot('quick-settings-veil');
            qs.menu._setDimmed(false);
            await wait(400);
            lines.push(`quick settings, submenu open: brightness ${b} in the ${light ? 'light' : 'dark'} style: ${light ? b > 127 : b < 127}`);
        }
        if (rect)
            win.move_frame(true, rect.x, rect.y);
        qs.menu.close();
        await wait(500);
        // Notification: banner, then in the clock menu list
        Main.notify('Material GNOME', 'Test notification: banner and calendar list');
        await wait(1200);
        await shoot('notification');
        await wait(6000);
        const dm = Main.panel.statusArea.dateMenu;
        dm.menu.open();
        await wait(1500);
        await shoot('calendar');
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
            lines.push(`weekdays without boxes (GNOME marks them "${heading.get_style_pseudo_class()}"): ${c.alpha === 0}`);
        }
        // With Blur my Shell: the menu background is ours (translucent surface_container), not its veil
        if (bms.length) {
            const c = dm.menu.box.get_theme_node().get_background_color();
            const light = St.Settings.get().color_scheme !== St.SystemColorScheme.PREFER_DARK;
            const lum = (c.red + c.green + c.blue) / 3;
            lines.push(`clock menu over the blur: rgba(${c.red},${c.green},${c.blue},${c.alpha}) ${light ? 'light' : 'dark'}: ${c.alpha > 100 && c.alpha < 255 && (light ? lum > 180 : lum < 80) && !(c.red === 30 && c.green === 30 && c.blue === 33)}`);
        }
        lines.push(`clock menu open: ${dm.menu.isOpen}`);
        // Dialog: our surface, readable (not the dark Blur my Shell veil in light)
        {
            const dmWasOpen = dm.menu.isOpen;
            dm.menu.close();
            await wait(400);
            const dialog = new ModalDialog.ModalDialog();
            dialog.contentLayout.add_child(new St.Label({text: 'End the test session', style_class: 'headline'}));
            dialog.addButton({label: 'Cancel', action: () => dialog.close(), key: Clutter.KEY_Escape});
            dialog.open();
            await wait(800);
            const box = dialog.dialogLayout._dialog ?? dialog.dialogLayout;
            const c = box.get_theme_node().get_background_color();
            const t = box.get_theme_node().get_foreground_color();
            await shoot('dialog');
            dialog.close();
            await wait(500);
            const lum = x => (x.red + x.green + x.blue) / 3;
            lines.push(`dialog: background rgba(${c.red},${c.green},${c.blue},${c.alpha}), contrasted text: ${Math.abs(lum(c) - lum(t)) > 100 && !(c.red === 30 && c.green === 30 && c.blue === 33)}`);
            if (dmWasOpen)
                dm.menu.open();
            await wait(300);
        }
        dm.menu.close();
        await wait(500);
        // Context menu of a dock app
        const appIcon = dock.icons()[0];
        appIcon.popupMenu();
        await wait(1000);
        await shoot('menu');
        const menuBox = appIcon._menu?.box;
        const mc = menuBox?.get_theme_node().get_background_color();
        const blurred = Main.extensionManager.lookup('blur-my-shell@aunetx')?.state === 1;
        lines.push(`context menu open, ${blurred ? 'translucent (Blur my Shell)' : 'opaque'} background: ${Boolean(appIcon._menu?.isOpen) && (blurred ? mc?.alpha < 255 : mc?.alpha === 255)}`);
        appIcon._menu?.close();
        await wait(500);
        // Volume OSD, then workspace switcher
        Main.osdWindowManager.showAll(new Gio.ThemedIcon({name: 'audio-volume-medium-symbolic'}), null, 0.6, 1);
        await wait(800);
        await shoot('osd');
        const osd = Main.osdWindowManager._osdWindows?.[0]?._hbox;
        lines.push(`OSD as a pill (radius ${osd?.get_theme_node().get_border_radius(0)} px): ${osd?.get_theme_node().get_border_radius(0) >= osd?.height / 2 - 1}`);
        const [, osdY] = osd.get_transformed_position();
        const [, dockY] = dock.bar.get_transformed_position();
        lines.push(`OSD above the dock (bottom ${Math.round(osdY + osd.height)}, dock ${Math.round(dockY)}): ${osdY + osd.height <= dockY}`);
        await wait(2500);
        const ws = new (await import('resource:///org/gnome/shell/ui/workspaceSwitcherPopup.js')).WorkspaceSwitcherPopup();
        ws.display(0);
        await wait(250);
        await shoot('workspaces');
        const wsBox = ws.get_first_child()?._list;
        if (wsBox) {
            const [, wsY] = wsBox.get_transformed_position();
            lines.push(`workspace switcher above the dock: ${wsY + wsBox.height <= dockY}`);
        }
        ws.destroy();
    }
    Main.overview.show();
    await wait(1500);
    lines.push(`overview: dock hidden: ${!dock.actor.visible}`);
    lines.push(`overview: reserved space unchanged (${before} → ${area()}): ${area() === before}`);
    await shoot('overview');
    Main.overview.hide();
    await wait(1500);
    lines.push(`back to the desktop: dock visible: ${dock.actor.visible}`);

    // Top bar (panel.js): attached to the edge when a window is maximized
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
        lines.push(`top bar: attached with a maximized window: ${attached}, setting off: detached: ${off}, window restored: detached: ${!Main.panel.has_style_class_name('material-attached')}`);
    }

    // Dock icon padding
    {
        const icon = dock.icons()[0];
        const w6 = Math.round(icon.width);
        settings.set_int('dock-icon-padding', 2);
        await wait(600);
        const w2 = Math.round(icon.width);
        settings.reset('dock-icon-padding');
        await wait(600);
        lines.push(`icon padding 6 → 2: tile ${w6} → ${w2} px: ${w6 === 60 && w2 === 52}`);
    }

    // Icon position of each window (icon geometry) = its dock icon:
    // that is where GNOME's minimize and Compiz alike magic lamp dive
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
        lines.push(`minimize toward the dock icon (${ok ? `${r.x},${r.y} ${r.width}×${r.height}` : 'none'}): ${ok && geometryMatches()}`);
    }

    // Compiz alike magic lamp: minimizing lands in the middle of the dock icon, not at the screen edge
    if (Main.extensionManager.lookup('compiz-alike-magic-lamp-effect@hermes83.github.com')?.state === 1) {
        const w = global.display.focus_window;
        const actor = w.get_compositor_private();
        const [, r] = w.get_icon_geometry();
        const arrival = name => {
            const e = actor.get_effect(name);
            return e ? Math.round(e.iconMonitor.y + e.iconMonitor.height - e.icon.height) : null;
        };
        const center = Math.round(r.y + r.height / 2);
        // Previews open during the animation: the thumbnail must not show the deformation
        const lampIcon = dock.icons().find(i => i.app.get_windows().includes(w));
        if (lampIcon)
            dock.previews._open(lampIcon);
        w.minimize();
        await wait(60);
        const down = arrival('minimize-magic-lamp-effect');
        const clones = [];
        const findClones = a => a.get_children().forEach(c => c instanceof Clutter.Clone ? clones.push(c) : findClones(c));
        if (dock.previews.actor)
            findClones(dock.previews.actor);
        const deformed = clones.some(c => c.source?.get_effects().some(e => e instanceof Clutter.DeformEffect));
        await wait(300);
        await shoot('lamp-previews');
        dock.previews.close();
        lines.push(`magic lamp: previews during the animation without the deformation (${clones.length} thumbnails): ${clones.length > 0 && !deformed}`);
        await wait(2000);
        const minimized = w.minimized;
        w.unminimize();
        await wait(60);
        const up = arrival('unminimize-magic-lamp-effect');
        await wait(2000);
        w.activate(global.get_current_time());
        await wait(500);
        lines.push(`magic lamp: minimize toward ${down} (icon middle ${center}, screen edge ${global.stage.height}): ${down === center && minimized}`);
        lines.push(`magic lamp: back from ${up}, window restored: ${up === center && !w.minimized}`);
    }

    move(800, 300);
    settings.set_string('dock-autohide', 'intellihide');
    await wait(800);
    lines.push(`intellihide, nothing over it: dock visible: ${dock.actor.visible}`);
    const win = global.display.focus_window;
    setMaximized(win, true);
    await wait(1500);
    lines.push(`maximized window: dock hidden: ${!dock.actor.visible}`);
    lines.push(`dock hidden: minimize still aims at the icon (dock shown): ${geometryMatches()}`);
    await shoot('hidden');
    move(800, global.stage.height - 1);
    await wait(800);
    lines.push(`pointer at the bottom of the screen: dock back: ${dock.actor.visible}`);
    await shoot('revealed');
    move(800, 300);
    await wait(1200);
    lines.push(`pointer gone: dock hidden again: ${!dock.actor.visible}`);
    setMaximized(win, false);
    await wait(1200);
    lines.push(`window restored: dock back: ${dock.actor.visible}`);
    // Dock visible in the overview with auto-hide (no reserved space):
    // the overview must stop above the dock
    settings.set_boolean('dock-show-in-overview', true);
    await wait(300);
    Main.overview.show();
    await wait(1500);
    {
        const ws = Main.overview._overview.controls._workspacesDisplay;
        const [, wsY] = ws.get_transformed_position();
        const [, dockY] = dock.bar.get_transformed_position();
        lines.push(`overview + auto-hide: dock visible: ${dock.actor.visible}`);
        lines.push(`overview + auto-hide: workspaces above the dock (bottom ${Math.round(wsY + ws.height)} ≤ ${Math.round(dockY)}): ${wsY + ws.height <= dockY}`);
        await shoot('overview-dock');
    }
    Main.overview.hide();
    await wait(1500);
    settings.set_boolean('dock-show-in-overview', false);
    settings.set_string('dock-autohide', 'never');
    await wait(800);

    const height = dock.actor.height;
    settings.set_int('dock-icon-size', 64);
    await wait(800);
    lines.push(`size 64: icons ${dock.icons()[0].icon.iconSize} px, dock ${height} → ${dock.actor.height} px`);
    settings.set_int('dock-icon-size', 48);
    await wait(800);
    lines.push(`size 48: dock ${dock.actor.height} px`);

    // Quick settings always in the dock; workspace indicator on the left; battery bar on the right
    const qs = Main.panel.statusArea.quickSettings;
    const act = Main.panel.statusArea.activities;
    const battery = Main.panel.statusArea.materialBattery;
    lines.push(`quick settings in the dock: ${dock.bar.contains(qs.container)}`);
    lines.push(`workspace indicator in the left island, visible: ${act.container.get_parent() === Main.panel._leftBox && act.visible}`);
    lines.push(`battery bar last in the right island: ${Main.panel._rightBox.get_last_child() === battery?.container}`);
    // Privacy chip: hidden while nothing records; with the microphone in use (simulated), a chip
    // first in the right island, 4 px from its edges
    {
        const privacy = Main.panel.statusArea.materialPrivacy;
        const hidden = privacy && !privacy.visible;
        let shown = false, first = false, insets = [], opening = [], full = 0, closing = [];
        if (privacy) {
            const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
            const animations = iface.get_boolean('enable-animations');
            iface.set_boolean('enable-animations', true);
            privacy._micInUse = () => true;
            privacy._sync();
            await wait(90);
            opening = [privacy.visible, Math.round(privacy.width)];
            await wait(500);
            full = Math.round(privacy.width);
            await shoot('privacy');
            const right = Main.panel._rightBox;
            const chip = privacy.get_first_child();
            const [rx, ry] = right.get_transformed_position();
            const [cx, cy] = chip.get_transformed_position();
            shown = privacy.visible && privacy._mic.visible && !privacy._camera.visible;
            first = right.get_children().find(c => c.visible && c.width > 0) === privacy.container;
            insets = [Math.round(cx - rx), Math.round(cy - ry), Math.round(ry + right.height - cy - chip.height)];
            delete privacy._micInUse;
            privacy._sync();
            await wait(60);
            closing = [privacy.visible, Math.round(privacy.width)];
            await wait(300);
            iface.set_boolean('enable-animations', animations);
        }
        lines.push(`privacy chip: hidden at rest (${hidden}), shown for the microphone (${shown}), first in the right island (${first}), insets left/top/bottom ${insets}: ${hidden && shown && first && insets.every(i => i === 4) && !privacy.visible}`);
        // It opens and closes in width (not popping in and out)
        lines.push(`privacy chip animated: opening ${opening}, full ${full}, closing ${closing}: ` +
            `${opening[0] && opening[1] > 0 && opening[1] < full && closing[0] && closing[1] > 0 && closing[1] < full}`);
        // Clock chip: 4 px from every edge of the center island
        const center = Main.panel._centerBox;
        const clock = Main.panel.statusArea.dateMenu?._clockDisplay;
        if (clock) {
            const [bx, by] = center.get_transformed_position();
            const [kx, ky] = clock.get_transformed_position();
            const clockInsets = [Math.round(kx - bx), Math.round(bx + center.width - kx - clock.width),
                Math.round(ky - by), Math.round(by + center.height - ky - clock.height)];
            lines.push(`clock chip insets left/right/top/bottom ${clockInsets}: ${center.get_n_children() !== 1 || clockInsets.every(i => i === 4)}`);
        }
    }
    {
        const chip = () => Math.round(qs.get_transformed_size()[1]);
        const h48 = chip();
        settings.set_int('dock-icon-size', 64);
        await wait(800);
        const h64 = chip();
        await shoot('quick-settings-64');
        settings.set_int('dock-icon-size', 48);
        await wait(800);
        lines.push(`quick settings chip follows the dock size: ${h48} px (icons 48) → ${h64} px (icons 64): ${h48 === 60 && h64 === 76}`);
    }
    qs.menu.open();
    await wait(800);
    {
        const [, menuY] = qs.menu.box.get_transformed_position();
        const [, menuH] = qs.menu.box.get_transformed_size();
        const [, barY] = dock.bar.get_transformed_position();
        const bottom = menuY + menuH;
        lines.push(`menu open above the dock (bottom ${Math.round(bottom)} ≤ ${Math.round(barY)}): ${qs.menu.isOpen && menuH > 0 && bottom <= barY}`);
    }
    await shoot('quick-settings');
    qs.menu.close();
    await wait(600);
    settings.set_string('dock-autohide', 'always');
    move(800, 300);
    await wait(1500);
    const wasHidden = !dock.actor.visible;
    Main.panel.toggleQuickSettings();
    await wait(800);
    lines.push(`Super+S, dock hidden before (${wasHidden}): dock back and menu open: ${dock.actor.visible && qs.menu.isOpen}`);
    qs.menu.close();
    await wait(1500);
    lines.push(`menu closed: dock hidden again: ${!dock.actor.visible}`);
    settings.set_string('dock-autohide', 'never');
    await wait(800);

    settings.set_boolean('dock-enabled', false);
    await wait(600);
    lines.push(`dock disabled: removed: ${ext._dock === null}`);
    lines.push(`dock disabled: quick settings given back to the bar: ${qs.container.get_parent() === Main.panel._rightBox}`);
    settings.set_boolean('dock-enabled', true);
    await wait(1000);
    lines.push(`dock enabled again: ${ext._dock !== null && ext._dock.actor.visible}`);
    lines.push(`dock enabled again: quick settings back in the dock: ${ext._dock?.bar.contains(qs.container)}`);
    // Dock radius and padding
    {
        const d = ext._dock;
        const h = d.actor.height;
        settings.set_int('dock-radius', 16);
        settings.set_int('dock-padding', 10);
        await wait(800);
        lines.push(`dock radius 16, padding 10: style "${d.bar.get_style()}", height ${h} → ${d.actor.height} px`);
        await shoot('dock-radius');
        settings.reset('dock-radius');
        settings.reset('dock-padding');
        await wait(500);
    }

    // Alt+Tab from the keyboard (virtual keyboard): Alt held, Tab, then Alt released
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
        lines.push(`Alt+Tab: Material switcher open: ${Boolean(list?.has_style_class_name('material-switcher'))}, ${list?.icons.length} windows`);
        await shoot('alttab');
        // Deck of cards: the selected window in front (on top, full size); another Tab shuffles,
        // the front card going under the deck
        {
            const front = () => list._items[list._highlighted];
            const settled = card => Math.abs(card.translation_x) < 1 && Math.abs(card.scale_x - 1) < 0.01;
            const first = [list._highlighted, list._cards.get_last_child() === front(), settled(front())];
            const leaving = front();
            const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
            const animations = iface.get_boolean('enable-animations');
            iface.set_boolean('enable-animations', true);
            key(Clutter.KEY_Tab, true);
            key(Clutter.KEY_Tab, false);
            await wait(100);
            const shuffling = leaving.get_transition('translation-x') !== null;
            await wait(600);
            const second = [list._highlighted, list._cards.get_last_child() === front(), settled(front())];
            const under = list._cards.get_first_child() === leaving;
            await shoot('alttab-next');
            iface.set_boolean('enable-animations', animations);
            lines.push(`Alt+Tab deck: card ${first[0]} in front (on top ${first[1]}, full size ${first[2]}); Tab: shuffling (${shuffling}), card ${second[0]} in front (on top ${second[1]}, full size ${second[2]}), the previous one under the deck (${under}): ` +
                `${first[1] && first[2] && shuffling && second[0] !== first[0] && second[1] && second[2] && under}`);
            // Back to the first selection (Shift+Tab) for the check after Alt is released
            key(Clutter.KEY_Shift_L, true);
            key(Clutter.KEY_Tab, true);
            key(Clutter.KEY_Tab, false);
            key(Clutter.KEY_Shift_L, false);
            await wait(400);
        }
        key(Clutter.KEY_Alt_L, false);
        await wait(800);
        const after = global.display.focus_window;
        lines.push(`Alt released: another window in front: ${after !== before} (${before?.get_title()} → ${after?.get_title()})`);
        settings.set_boolean('alttab-enabled', false);
        await wait(300);
        key(Clutter.KEY_Alt_L, true);
        await wait(100);
        key(Clutter.KEY_Tab, true);
        key(Clutter.KEY_Tab, false);
        await wait(800);
        const gnome = Main.uiGroup.get_children().map(c => c._switcherList).find(Boolean);
        lines.push(`Alt+Tab disabled in the settings: GNOME switcher: ${Boolean(gnome) && !gnome.has_style_class_name('material-switcher')}`);
        key(Clutter.KEY_Alt_L, false);
        await wait(600);
        settings.set_boolean('alttab-enabled', true);
    }
    // Shell theme tied to the extension (no User Themes in this test shell)
    {
        const St = (await import('gi://St')).default;
        const sheet = () => St.ThemeContext.get_for_stage(global.stage).get_theme()?.application_stylesheet?.get_path() ?? null;
        const material = p => Boolean(p?.includes('/Material-You/gnome-shell/gnome-shell'));
        lines.push(`Material You theme loaded by the extension: ${material(sheet())}`);
        // Light or dark variant depending on the style, switched immediately like GNOME's theme
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        const scheme = iface.get_string('color-scheme');
        const islandColor = () => {
            const c = Main.panel._leftBox.get_theme_node().get_background_color();
            return (c.red + c.green + c.blue) / 3;
        };
        // Reloading the theme restyles the whole shell: once per style change, and not at all
        // when matugen rewrites the stylesheets identically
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
        // Start from the light style whatever the session uses, then switch to dark
        iface.set_string('color-scheme', 'default');
        await wait(1000);
        reloads = 0;
        // Time from the style change to the new theme (the dark variant is not parsed yet)
        let since = GLib.get_monotonic_time(), firstMs = null;
        const timer = ctx.connect('changed', () => (firstMs ??= (GLib.get_monotonic_time() - since) / 1000));
        iface.set_string('color-scheme', 'prefer-dark');
        await wait(1000);
        const switchReloads = reloads;
        ctx.disconnect(counter);
        ctx.disconnect(timer);
        // Both variants stay parsed: once the other one is prepared, switching reuses it
        {
            const darkTheme = ctx.get_theme();
            await wait(2600);
            since = GLib.get_monotonic_time();
            let preparedMs = null;
            const timer2 = ctx.connect('changed', () => (preparedMs ??= (GLib.get_monotonic_time() - since) / 1000));
            iface.set_string('color-scheme', 'default');
            await wait(2600);
            const lightTheme = ctx.get_theme();
            iface.set_string('color-scheme', 'prefer-dark');
            await wait(1000);
            ctx.disconnect(timer2);
            lines.push(`style switch: ${Math.round(firstMs)} ms parsing, ${Math.round(preparedMs)} ms with the variant kept in memory`);
            lines.push(`both variants kept: back to dark with the same parsed theme: ${ctx.get_theme() === darkTheme && lightTheme !== darkTheme}`);
        }
        lines.push(`stylesheets rewritten identically: ${rewriteReloads} reload: ${rewriteReloads === 0}`);
        lines.push(`style change: ${switchReloads} reload: ${switchReloads === 1}`);
        // Palette change (material-you-gnome): crossfade. "start" covers the screen with a still image
        // and answers "ready"; the CSS changes underneath; "end" reloads the theme at once (not 300 ms
        // later) and the image fades out
        {
            const animations = iface.get_boolean('enable-animations');
            iface.set_boolean('enable-animations', true);
            await wait(300);
            let transitionReloads = 0;
            const counter2 = ctx.connect('changed', () => transitionReloads++);
            const uiGroup = Main.layoutManager.uiGroup;
            settings.set_string('theme-transition', 'start');
            await wait(600);
            const ready = settings.get_string('theme-transition') === 'ready';
            const overlay = uiGroup.get_last_child();
            const covered = Boolean(overlay?.content) && overlay.width === global.stage.width;
            const file = dir.get_child(`gnome-shell-${iface.get_string('color-scheme') === 'prefer-dark' ? 'dark' : 'light'}.css`);
            const original = file.load_contents(null)[1];
            file.replace_contents(new TextEncoder().encode(`${new TextDecoder().decode(original)}\n/* transition test */\n`),
                null, false, Gio.FileCreateFlags.NONE, null);
            await wait(100);
            const reloadsUnder = transitionReloads;
            settings.set_string('theme-transition', 'end');
            await wait(50);
            const reloadsAtEnd = transitionReloads;
            await wait(1300);
            const gone = !uiGroup.get_children().includes(overlay);
            ctx.disconnect(counter2);
            file.replace_contents(original, null, false, Gio.FileCreateFlags.NONE, null);
            iface.set_boolean('enable-animations', animations);
            await wait(800);
            lines.push(`palette change: screen covered (${ready ? 'ready' : 'no answer'}): ${ready && covered}`);
            lines.push(`palette change: no reload under the image before "end" (${reloadsUnder}), one at "end" (${reloadsAtEnd}): ${reloadsUnder === 0 && reloadsAtEnd === 1}`);
            lines.push(`palette change: image faded out and removed: ${gone && settings.get_string('theme-transition') === ''}`);
        }
        // Light/dark switch with animations: covered at once with the old style, the shell switches
        // underneath, and the image goes away even without the service (no "end" here)
        {
            const animations = iface.get_boolean('enable-animations');
            iface.set_boolean('enable-animations', true);
            await wait(300);
            const uiGroup = Main.layoutManager.uiGroup;
            const before = sheet();
            iface.set_string('color-scheme', iface.get_string('color-scheme') === 'prefer-dark' ? 'default' : 'prefer-dark');
            await wait(250);
            // The still image: a full-screen widget showing a picture (not necessarily the last child)
            const overlay = uiGroup.get_children().find(c => c.content && c.width === global.stage.width &&
                c.height === global.stage.height);
            const covered = Boolean(overlay);
            const switched = sheet() !== before;
            await wait(2600);
            const gone = !uiGroup.get_children().includes(overlay);
            iface.set_string('color-scheme', 'prefer-dark');
            await wait(2600);
            iface.set_boolean('enable-animations', animations);
            await wait(300);
            lines.push(`style switch: covered at once (${covered}), shell switched underneath (${switched}), image gone after the timeout (${gone}): ${covered && switched && gone}`);
            // The service says it is working (new icons, a few seconds): the image waits for "end"
            iface.set_boolean('enable-animations', true);
            await wait(300);
            iface.set_string('color-scheme', 'default');
            await wait(100);
            settings.set_string('theme-transition', 'preparing');
            await wait(2500);
            const image = uiGroup.get_children().find(c => c.content && c.width === global.stage.width &&
                c.height === global.stage.height);
            settings.set_string('theme-transition', 'end');
            await wait(1300);
            const goneAtEnd = !uiGroup.get_children().includes(image);
            iface.set_string('color-scheme', 'prefer-dark');
            await wait(2600);
            iface.set_boolean('enable-animations', animations);
            await wait(300);
            lines.push(`style switch, service working: image still there after 2.5 s (${Boolean(image)}), gone after "end" (${goneAtEnd}): ${Boolean(image) && goneAtEnd && settings.get_string('theme-transition') === ''}`);
        }
        const darkSheet = sheet(), darkIsland = islandColor();
        await shoot('style-dark');
        iface.set_string('color-scheme', 'default');
        await wait(1000);
        const lightSheet = sheet(), lightIsland = islandColor();
        await shoot('style-light');
        iface.set_string('color-scheme', scheme);
        await wait(1000);
        lines.push(`dark style: ${darkSheet?.split('/').pop()}, dark islands (${Math.round(darkIsland)}): ${Boolean(darkSheet?.endsWith('-dark.css')) && darkIsland < 80}`);
        lines.push(`light style: ${lightSheet?.split('/').pop()}, light islands (${Math.round(lightIsland)}): ${Boolean(lightSheet?.endsWith('-light.css')) && lightIsland > 180}`);
        Main.setThemeStylesheet(null);
        Main.loadTheme();
        await wait(1000);
        lines.push(`shell theme reloaded by something else: Material You put back: ${material(sheet())}`);
        const uuid = 'material-gnome@radinux.local';
        Main.extensionManager.disableExtension(uuid);
        await wait(1000);
        lines.push(`extension disabled: GNOME default theme (${sheet()}): ${sheet() === null}`);
        await shoot('theme-default');
        Main.extensionManager.enableExtension(uuid);
        await wait(1500);
        lines.push(`extension enabled again: Material You back: ${material(sheet())}`);
    }
    GLib.file_set_contents(`${OUT}/settings.txt`, lines.join('\n') + '\n');

    GLib.spawn_command_line_async('gnome-extensions prefs material-gnome@radinux.local');
    await wait(6000);
    await shoot('settings');
}

// PREVIEW_SHELL_SCREENSHOTS=1 (tools/screenshots.sh): clean scenes for the README instead of the checks,
// named <dark|light>-<scene>.png. Notifications are cleared and the Wi-Fi name is replaced.
async function screenshots(move) {
    const dark = St.Settings.get().color_scheme === St.SystemColorScheme.PREFER_DARK;
    const shot = name => shoot(`${dark ? 'dark' : 'light'}-${name}`);
    const clearNotifications = () => Main.messageTray.getSources().forEach(source => source.destroy());
    const ext = Main.extensionManager.lookup('material-gnome@radinux.local')?.stateObj;
    const dock = ext?._dock;

    // Settings (Appearance, with the Material GNOME wallpapers) on the left, Calculator on the right
    GLib.spawn_command_line_async('gnome-control-center background');
    await wait(6000);
    const windows = global.get_window_actors().map(a => a.meta_window);
    const byApp = id => windows.find(w => Shell.WindowTracker.get_default().get_window_app(w)?.get_id() === id);
    const settingsWin = byApp('org.gnome.Settings.desktop');
    const calculator = byApp('org.gnome.Calculator.desktop');
    const editor = byApp('org.gnome.TextEditor.desktop');
    editor?.minimize();
    settingsWin?.move_resize_frame(true, 150, 90, 880, 700);
    calculator?.move_resize_frame(true, 1080, 230, 370, 520);
    settingsWin?.activate(global.get_current_time());
    move(800, 450);
    await wait(2000);
    clearNotifications();
    await wait(4000);
    await shot('desktop');

    // Window previews over the Calculator icon
    const icon = dock?.icons().find(i => i.app.get_id() === 'org.gnome.Calculator.desktop');
    if (icon) {
        dock.previews._open(icon);
        await wait(1000);
        await shot('previews');
        dock.previews.close();
        await wait(500);
    }

    // Quick settings, Wi-Fi name replaced
    const qs = Main.panel.statusArea.quickSettings;
    qs.menu.open();
    await wait(800);
    for (const tile of qs.menu._grid?.get_children() ?? []) {
        const name = `${tile.constructor.name} ${tile.icon_name ?? ''}`;
        if (tile.subtitle && /wireless|wifi|network/i.test(name))
            tile.subtitle = 'Home';
    }
    await wait(300);
    await shot('quick-settings');
    qs.menu.close();
    await wait(600);

    // Clock menu
    clearNotifications();
    const dm = Main.panel.statusArea.dateMenu;
    dm.menu.open();
    await wait(1200);
    await shot('calendar');
    dm.menu.close();
    await wait(600);

    // Alt+Tab
    editor?.unminimize();
    editor?.move_resize_frame(true, 400, 160, 800, 560);
    await wait(800);
    const seat = global.stage.context.get_backend().get_default_seat();
    const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const key = (keyval, pressed) => keyboard.notify_keyval(GLib.get_monotonic_time(), keyval,
        pressed ? Clutter.KeyState.PRESSED : Clutter.KeyState.RELEASED);
    key(Clutter.KEY_Alt_L, true);
    await wait(100);
    key(Clutter.KEY_Tab, true);
    key(Clutter.KEY_Tab, false);
    await wait(1000);
    await shot('alttab');
    key(Clutter.KEY_Escape, true);
    key(Clutter.KEY_Escape, false);
    key(Clutter.KEY_Alt_L, false);
    await wait(800);

    // Overview and app grid
    Main.overview.show();
    await wait(1500);
    await shot('overview');
    Main.overview.hide();
    await wait(1200);
    if (dock) {
        dock._launcher.emit('clicked', 1);
        await wait(1500);
        await shot('grid');
        dock._launcher.emit('clicked', 1);
        await wait(1200);
    }
}


const near01 = (a, b) => Math.abs(a - b) < 0.01;

// Tiling: rectangle of a zone (same formula as tiling.js)
function zoneRect([fx, fy, fw, fh], area, gap) {
    const px = f => area.x + gap + f * (area.width - gap);
    const py = f => area.y + gap + f * (area.height - gap);
    const x = Math.round(px(fx));
    const y = Math.round(py(fy));
    return {x, y, width: Math.round(px(fx + fw)) - gap - x, height: Math.round(py(fy + fh)) - gap - y};
}

const closeTo = (a, b, tolerance = 3) => Math.abs(a - b) <= tolerance;
const placed = (win, r, size = true) => {
    const f = win.get_frame_rect();
    return closeTo(f.x, r.x) && closeTo(f.y, r.y) && (!size || (closeTo(f.width, r.width) && closeTo(f.height, r.height)));
};
const fmt = r => `${r.x},${r.y} ${r.width}x${r.height}`;

// Window drags with the virtual pointer: pressed in the title bar (where GTK starts a move), moved
// in steps like a real mouse. `during(i)` runs at each step, `beforeRelease` just before the drop.
async function dragWindow(tiling, win, toX, toY, move, pointer, {during = null, beforeRelease = null} = {}) {
    const time = () => GLib.get_monotonic_time();
    let started = false, fromX = 0, fromY = 0;
    for (const at of [0.5, 0.4, 0.62, 0.3]) {
        const f = win.get_frame_rect();
        fromX = Math.round(f.x + f.width * at);
        fromY = f.y + 14;
        move(fromX, fromY);
        await wait(300);
        pointer.notify_button(time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
        await wait(100);
        for (let i = 1; i <= 4; i++) {
            move(fromX + i * 6, fromY + i * 3);
            await wait(40);
        }
        await wait(200);
        if (tiling._drag) {
            started = true;
            break;
        }
        pointer.notify_button(time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
        await wait(400);
    }
    if (!started)
        return false;
    const steps = 30;
    const [sx, sy] = global.get_pointer();
    for (let i = 1; i <= steps; i++) {
        move(Math.round(sx + (toX - sx) * i / steps), Math.round(sy + (toY - sy) * i / steps));
        await wait(30);
        if (during)
            await during(i);
    }
    await wait(500);
    if (beforeRelease)
        await beforeRelease();
    pointer.notify_button(time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
    await wait(1200);
    return true;
}

async function testTiling(ext, move, pointer) {
    const tiling = ext._tiling;
    const settings = ext._settings;
    const lines = [];
    const out = () => GLib.file_set_contents(`${OUT}/tiling.txt`, lines.join('\n') + '\n');
    const windows = APPS.map(id => Shell.AppSystem.get_default().lookup_app(id)?.get_windows()[0]);
    const [calc, editor] = windows;
    if (!tiling?.active || !calc || !editor) {
        lines.push(`tiling active (${tiling?.active}) with two windows (${Boolean(calc)}, ${Boolean(editor)}): false`);
        out();
        return;
    }
    const gap = settings.get_int('tiling-gap');
    const area = () => editor.get_work_area_for_monitor(editor.get_monitor());
    const mutter = new Gio.Settings({schema_id: 'org.gnome.mutter'});
    const mutterKeys = new Gio.Settings({schema_id: 'org.gnome.mutter.keybindings'});
    const wmKeys = new Gio.Settings({schema_id: 'org.gnome.desktop.wm.keybindings'});
    lines.push(`GNOME edge tiling off (${mutter.get_boolean('edge-tiling')}), Super+Left free (${mutterKeys.get_strv('toggle-tiled-left')}), Super+Down free, Alt+F5 kept (${wmKeys.get_strv('unmaximize')}): ` +
        `${!mutter.get_boolean('edge-tiling') && mutterKeys.get_strv('toggle-tiled-left').length === 0 &&
            JSON.stringify(wmKeys.get_strv('unmaximize')) === '["<Alt>F5"]'}`);

    // 1. Edge: drag to the left edge, preview then left half; the other window is offered for the rest
    calc.minimize();
    editor.activate(global.get_current_time());
    editor.move_resize_frame(true, 400, 200, 700, 500);
    await wait(800);
    const own = {width: editor.get_frame_rect().width, height: editor.get_frame_rect().height};
    let preview = null;
    const left = zoneRect([0, 0, 0.5, 1], area(), gap);
    let tab = null;
    const dragged = await dragWindow(tiling, editor, 3, 450, move, pointer, {
        during: async i => {
            if (i === 3) {
                await wait(400);
                tab = {visible: tiling._picker._tab.visible && tiling._picker._tab.opacity === 255, shown: tiling._picker.shown};
                await shoot('tiling-tab');
            }
        },
        beforeRelease: async () => {
            preview = tiling._preview.rect && {...tiling._preview.rect};
            await shoot('tiling-preview');
        },
    });
    lines.push(`a window drag starts (title bar): ${dragged}`);
    lines.push(`while dragging: the tab under the center island, picker still in: ${Boolean(tab?.visible) && !tab.shown}`);
    lines.push(`left edge: preview ${preview && fmt(preview)} = left half ${fmt(left)}: ${Boolean(preview) && fmt(preview) === fmt(left)}`);
    lines.push(`left edge: the window is in the left half (${fmt(editor.get_frame_rect())}): ${placed(editor, left)}`);
    const assist = tiling.assist;
    const offered = assist?.items.map(i => i._window) ?? [];
    await shoot('tiling-assist');
    lines.push(`snap assist opens in the right half with the other window: ${Boolean(assist) && offered.includes(calc)}`);
    // Pick the calculator with a click
    const item = assist?.items.find(i => i._window === calc);
    const right = zoneRect([0.5, 0, 0.5, 1], area(), gap);
    if (item) {
        const [ix, iy] = item.get_transformed_position();
        move(Math.round(ix + item.width / 2), Math.round(iy + item.height / 2));
        await wait(300);
        pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
        await wait(60);
        pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
        await wait(1200);
    }
    lines.push(`picked from the assist: the calculator fills the right half (${fmt(calc.get_frame_rect())} for ${fmt(right)}): ${!calc.minimized && placed(calc, right, false)}`);
    lines.push(`assist closed afterwards: ${!tiling.assist}`);
    tiling._closeAssist();
    out();

    // 2. Resizing together: the editor's right edge pushes the calculator's left edge
    const startEditor = editor.get_frame_rect();
    const startCalc = calc.get_frame_rect();
    const [, , calcMinWidth] = [0, 0, startCalc.width];
    move(startEditor.x + startEditor.width + 4, startEditor.y + Math.round(startEditor.height / 2));
    await wait(400);
    pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
    await wait(150);
    for (let i = 1; i <= 20; i++) {
        move(startEditor.x + startEditor.width + 4 - i * 5, startEditor.y + Math.round(startEditor.height / 2));
        await wait(40);
    }
    await wait(400);
    const resizing = Boolean(tiling._resize);
    pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
    await wait(1000);
    const editorNow = editor.get_frame_rect();
    const calcNow = calc.get_frame_rect();
    lines.push(`resize together: grab on the editor's right edge (${resizing}), editor ${startEditor.width} → ${editorNow.width}, calculator x ${startCalc.x} → ${calcNow.x} (min width ${calcMinWidth}): ` +
        `${resizing && editorNow.width < startEditor.width - 50 && closeTo(calcNow.x, editorNow.x + editorNow.width + gap, 4)}`);
    out();

    // 3. Dragged away: own size back under the pointer, then the picker under the center island
    let restored = null;
    let picker = null;
    const island = Main.panel._centerBox;
    const [cx, cy] = island.get_transformed_position();
    const pickerX = Math.round(cx + island.width / 2);
    const pickerY = Math.round(cy + island.height + 4);
    const third = zoneRect([1 / 3, 0, 1 / 3, 1], area(), gap);
    // Each frame drawn while it follows the pointer: where the pointer is along the window's width
    // (it must not jump from side to side)
    const painted = [];
    const paintId = global.stage.connect('after-paint', () => {
        const drag = tiling._drag;
        const actor = editor.get_compositor_private();
        if (!drag || !actor)
            return;
        const [px] = global.get_pointer();
        painted.push({off: Math.round(px - actor.x - drag.rel * actor.width), w: Math.round(actor.width)});
    });
    const dragged2 = await dragWindow(tiling, editor, pickerX, pickerY, move, pointer, {
        during: async i => {
            if (i === 12) {
                await wait(400);
                const f = editor.get_frame_rect();
                const [px, py] = global.get_pointer();
                restored = {f, px, py};
            }
        },
        beforeRelease: async () => {
            // Over the middle zone of the thirds layout
            const zone = tiling._picker._zones.find(z => z.zone[0] > 0.3 && z.zone[0] < 0.4 && z.zone[2] < 0.34);
            const [zx, zy] = zone.widget.get_transformed_position();
            move(Math.round(zx + zone.widget.width / 2), Math.round(zy + zone.widget.height / 2));
            await wait(600);
            const cards = tiling._picker.actor.get_children();
            const [pickerX] = tiling._picker.actor.get_transformed_position();
            const [lastX] = cards.at(-1).get_transformed_position();
            picker = {
                fits: lastX + cards.at(-1).width <= pickerX + tiling._picker.actor.width - 8,
                shown: tiling._picker.shown,
                y: tiling._picker.actor.y,
                bottom: Math.round(cy + island.height),
                hovered: zone.widget.has_style_pseudo_class('checked'),
                preview: tiling._preview.rect && {...tiling._preview.rect},
            };
            await shoot('tiling-picker');
        },
    });
    global.stage.disconnect(paintId);
    // After its size came back (the first frames may still show the tiled size)
    // (one frame may be off once, when Mutter's own anchor is taken: never back and forth)
    const settled = painted.slice(painted.findIndex(p => closeTo(p.w, own.width, 30)) + 1);
    const jumps = settled.filter(p => Math.abs(p.off) > 6).length;
    lines.push(`following the pointer without shaking: ${jumps} frame(s) off by more than 6 px out of ${settled.length} (${settled.slice(0, 30).map(p => p.off).join(' ')}): ${settled.length > 10 && jumps <= 1}`);
    lines.push(`dragging a tiled window away: drag (${dragged2}), own size back ${restored && `${restored.f.width}x${restored.f.height}`} (${own.width}x${own.height}), under the pointer (${restored?.px} in ${restored?.f.x}…${restored && restored.f.x + restored.f.width}): ` +
        `${Boolean(restored) && closeTo(restored.f.width, own.width) && restored.px > restored.f.x && restored.px < restored.f.x + restored.f.width}`);
    lines.push(`picker: open (${picker?.shown}) below the center island (${picker?.y} = ${picker && picker.bottom + 6}), zone highlighted (${picker?.hovered}), preview ${picker?.preview && fmt(picker.preview)} = middle third ${fmt(third)}: ` +
        `${Boolean(picker?.shown) && picker.y === picker.bottom + 6 && picker.hovered && Boolean(picker.preview) && fmt(picker.preview) === fmt(third)}`);
    lines.push(`picker: every layout inside it, with its padding: ${Boolean(picker?.fits)}`);
    lines.push(`picker: the window lands in the middle third (${fmt(editor.get_frame_rect())}): ${placed(editor, third)}`);
    lines.push(`picker hidden after the drop: ${!tiling._picker.actor.visible || tiling._picker.actor.translation_y < 0}`);
    tiling._closeAssist();
    out();

    // 4. Shortcuts (virtual keyboard), Windows style
    const seat = global.stage.context.get_backend().get_default_seat();
    const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const key = async keyval => {
        const t = () => GLib.get_monotonic_time();
        keyboard.notify_keyval(t(), Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
        await wait(50);
        keyboard.notify_keyval(t(), keyval, Clutter.KeyState.PRESSED);
        keyboard.notify_keyval(t(), keyval, Clutter.KeyState.RELEASED);
        await wait(50);
        keyboard.notify_keyval(t(), Clutter.KEY_Super_L, Clutter.KeyState.RELEASED);
        await wait(1100);
    };
    editor.activate(global.get_current_time());
    await wait(300);
    await key(Clutter.KEY_Right);
    lines.push(`Super+Right from the middle third: right third: ${placed(editor, zoneRect([2 / 3, 0, 1 / 3, 1], area(), gap))}`);
    const assistAfterKey = Boolean(tiling.assist);
    await key(Clutter.KEY_Up);
    lines.push(`Super+Up (snap assist open: ${assistAfterKey}): its top half: ${placed(editor, zoneRect([2 / 3, 0, 1 / 3, 1 / 2], area(), gap)) && !tiling.assist}`);
    await key(Clutter.KEY_Down);
    lines.push(`Super+Down: the full column again: ${placed(editor, zoneRect([2 / 3, 0, 1 / 3, 1], area(), gap))}`);
    tiling._closeAssist();
    await key(Clutter.KEY_Left);
    await key(Clutter.KEY_Left);
    lines.push(`Super+Left twice: left third: ${placed(editor, zoneRect([0, 0, 1 / 3, 1], area(), gap))}`);
    tiling._closeAssist();
    editor.move_resize_frame(true, 400, 200, 700, 500);
    await wait(800);
    await key(Clutter.KEY_Left);
    tiling._closeAssist();
    await key(Clutter.KEY_Right);
    const back = editor.get_frame_rect();
    lines.push(`Super+Left then Super+Right: back to its own size (${back.width}x${back.height}): ${closeTo(back.width, own.width) && closeTo(back.height, own.height)}`);
    await key(Clutter.KEY_Up);
    lines.push(`Super+Up: maximized: ${editor.is_maximized()}`);
    await key(Clutter.KEY_Down);
    const unmax = editor.get_frame_rect();
    lines.push(`Super+Down: own size again (${unmax.width}x${unmax.height}): ${!editor.get_maximize_flags() && closeTo(unmax.width, own.width)}`);
    await key(Clutter.KEY_Up);
    await key(Clutter.KEY_Left);
    lines.push(`maximized then Super+Left: left half (${fmt(editor.get_frame_rect())}): ${!editor.get_maximize_flags() && placed(editor, zoneRect([0, 0, 0.5, 1], area(), gap))}`);
    tiling._closeAssist();
    tiling._closeAssist();
    out();

    // 5. Top edge outside the picker: maximized
    await dragWindow(tiling, editor, 200, 2, move, pointer);
    lines.push(`top edge (left of the picker): maximized: ${editor.is_maximized()}`);
    out();

    // 5b. A maximized window dragged: the bar leaves the edge and becomes islands again, the tab
    // follows the island; the picker opens on the tab, not 60 px below the island beside the picker
    let tabPlace = null, wide = null, onTab = null, besideTab = null, exitZone = null;
    const pickerWidth = tiling._picker.actor.width;
    const sideX = Math.round(cx + island.width / 2 + pickerWidth / 2 + 40);
    await dragWindow(tiling, editor, sideX, 400, move, pointer, {
        during: async i => {
            if (i === 15) {
                await wait(700);
                const [, iy] = island.get_transformed_position();
                tabPlace = {tab: tiling._picker._tab.y, island: Math.round(iy + island.height), attached: Main.panel.has_style_class_name('material-attached')};
                await shoot('tiling-tab-unmaximized');
            }
        },
        beforeRelease: async () => {
            const [, iy] = island.get_transformed_position();
            move(sideX, Math.round(iy + island.height + 60));
            await wait(600);
            wide = tiling._picker.shown;
            const tab = tiling._picker._tab;
            // Just above the tab (on the island): still in
            move(Math.round(tab.x + tab.width / 2), tab.y - 4);
            await wait(600);
            besideTab = tiling._picker.shown;
            move(Math.round(tab.x + tab.width / 2), Math.round(tab.y + tab.height / 2));
            await wait(600);
            onTab = {shown: tiling._picker.shown, width: tab.width, height: tab.height};
            await shoot('tiling-picker-tab');
            // Open: stays while on the picker, closes right out of it (below, beside)
            const picker = tiling._picker.actor;
            const edges = [];
            const onTabPoint = [tab.x + tab.width / 2, tab.y + tab.height / 2];
            for (const [x, y] of [
                [picker.x + 30, picker.y + picker.height - 4], [picker.x + 30, picker.y + picker.height + 4],
                onTabPoint, [picker.x - 4, picker.y + 30]]) {
                move(Math.round(x), Math.round(y));
                await wait(400);
                edges.push(tiling._picker.shown);
            }
            exitZone = edges;
            move(sideX, 400);
            await wait(600);
        },
    });
    lines.push(`maximized window dragged: the tab under the island (${tabPlace?.tab} = ${tabPlace && tabPlace.island + 6}, bar attached ${tabPlace?.attached}): ` +
        `${Boolean(tabPlace) && !tabPlace.attached && tabPlace.tab === tabPlace.island + 6}`);
    lines.push(`picker stays in 60 px below the island beside it (${wide}) and 4 px above the tab (${besideTab}), opens on the tab (${onTab?.shown}), tab ${onTab?.width}x${onTab?.height}: ` +
        `${wide === false && besideTab === false && Boolean(onTab?.shown) && onTab.width >= 120 && onTab.height >= 26}`);
    lines.push(`open picker: 4 px inside its bottom edge open (${exitZone?.[0]}), 4 px below closed (${exitZone?.[1]}), 4 px left of it closed (${exitZone?.[3]}): ` +
        `${exitZone?.[0] === true && exitZone[1] === false && exitZone[2] === true && exitZone[3] === false}`);
    tiling._closeAssist();
    out();

    // 6. Turned off: GNOME's settings come back; on again: taken over again
    settings.set_boolean('tiling-enabled', false);
    await wait(500);
    const restoredSettings = mutter.get_boolean('edge-tiling') && mutterKeys.get_strv('toggle-tiled-left').includes('<Super>Left') &&
        wmKeys.get_strv('unmaximize').includes('<Super>Down');
    lines.push(`off: GNOME edge tiling and Super+arrows back (${mutter.get_boolean('edge-tiling')}, ${mutterKeys.get_strv('toggle-tiled-left')}, ${wmKeys.get_strv('unmaximize')}): ${restoredSettings && !tiling.active}`);
    settings.reset('tiling-enabled');
    await wait(500);
    lines.push(`on again: ${tiling.active && !mutter.get_boolean('edge-tiling')}`);
    if (editor.get_maximize_flags())
        editor.unmaximize();
    move(800, 500);
    out();
    await testAutoTiling(ext, move, pointer);
}

// Auto-tiling: switched from the icon in the top bar; windows share the screen as a tree
async function testAutoTiling(ext, move, pointer) {
    const tiling = ext._tiling;
    const settings = ext._settings;
    const lines = [];
    const out = () => GLib.file_set_contents(`${OUT}/autotile.txt`, lines.join('\n') + '\n');
    const [calc, editor] = APPS.map(id => Shell.AppSystem.get_default().lookup_app(id)?.get_windows()[0]);
    const gap = settings.get_int('tiling-gap');
    const ws = global.workspace_manager.get_active_workspace();
    const monitor = editor.get_monitor();
    const area = () => editor.get_work_area_for_monitor(monitor);
    const zr = zone => zoneRect(zone, area(), gap);
    calc.unminimize();
    if (editor.get_maximize_flags())
        editor.unmaximize();
    await wait(800);

    const indicator = tiling.indicator;
    const inIsland = Boolean(indicator) && Main.panel.statusArea.materialTiling === indicator &&
        indicator.get_parent()?.get_parent() === Main.panel._rightBox;
    const iconName = () => indicator?._icon.gicon?.get_file?.().get_basename() ?? '';
    lines.push(`icon in the right island, floating (${iconName()}): ${inIsland && iconName().includes('floating')}`);
    indicator.menu.open(false);
    await wait(400);
    await shoot('autotile-menu');
    indicator._switch.toggle();
    await wait(300);
    indicator.menu.close(false);
    await wait(1500);
    lines.push(`switch in its menu: auto-tiling on (${settings.get_string('tiling-mode')}), icon ${iconName()}: ` +
        `${settings.get_string('tiling-mode') === 'auto' && Boolean(tiling.auto) && iconName().includes('auto')}`);
    const left = zr([0, 0, 0.5, 1]), right = zr([0.5, 0, 0.5, 1]);
    const sideBySide = () => (placed(calc, left, false) && placed(editor, right)) || (placed(editor, left) && placed(calc, right, false));
    lines.push(`two windows side by side (${fmt(editor.get_frame_rect())}, ${fmt(calc.get_frame_rect())}): ${sideBySide()}`);
    await shoot('autotile-two');
    out();

    // A new window splits the focused one along its longer side
    editor.activate(global.get_current_time());
    await wait(500);
    const before = tiling.auto.zones(ws, monitor).get(editor);
    const app = Shell.AppSystem.get_default().lookup_app(APPS[1]);
    app.open_new_window(-1);
    await wait(3000);
    const third = app.get_windows().find(w => w !== editor);
    const zones = tiling.auto.zones(ws, monitor);
    const z3 = third && zones.get(third), ze = zones.get(editor);
    const split = Boolean(z3 && ze && before) && near01(ze[2] + z3[2], before[2]) && near01(ze[1], before[1]) && near01(ze[3], before[3]);
    await shoot('autotile-three');
    lines.push(`new window: 3 places (${zones.size}), the editor's split in two side by side (${JSON.stringify(ze?.map(v => +v.toFixed(3)))}, ${JSON.stringify(z3?.map(v => +v.toFixed(3)))}), in place: ` +
        `${zones.size === 3 && split && placed(third, zr(z3)) && placed(editor, zr(ze))}`);
    third?.delete(global.get_current_time());
    await wait(1500);
    lines.push(`closed: the editor gets its half back: ${sideBySide()}`);
    out();

    // New windows that do not wait for their place: one opens maximized (an app remembering it),
    // one sets its own size just after opening
    const openNew = async meddle => {
        const id = global.display.connect('window-created', (display, win) => {
            global.display.disconnect(id);
            win.connectObject('shown', () => {
                win.disconnectObject(meddle);
                meddle(win);
            }, meddle);
        });
        app.open_new_window(-1);
        await wait(8000);
        return app.get_windows().find(w => w !== editor);
    };
    for (const [what, meddle] of [
        ['opened maximized', win => win.maximize()],
        ['set its own size after opening', win => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            win.move_resize_frame(true, 200, 150, 900, 600);
            return GLib.SOURCE_REMOVE;
        })],
        // Slow apps (OnlyOffice) set their saved geometry seconds after opening
        ['set its own size 4.5 s after showing', win => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 4500, () => {
            win.move_resize_frame(true, 200, 150, 900, 600);
            return GLib.SOURCE_REMOVE;
        })],
    ]) {
        const win = await openNew(meddle);
        const zone = win && tiling.auto.zones(ws, monitor).get(win);
        lines.push(`new window ${what}: tiled (${win && fmt(win.get_frame_rect())}, maximized ${Boolean(win?.get_maximize_flags())}): ` +
            `${Boolean(zone) && !win.get_maximize_flags() && placed(win, zr(zone))}`);
        await shoot(`autotile-new-${what.split(' ').slice(0, 2).join('-')}`);
        win?.delete(global.get_current_time());
        await wait(1500);
    }
    lines.push(`both closed: side by side again: ${sideBySide()}`);
    out();

    // Minimized: the other one fills the screen (with the gap, not maximized); back: halves again
    editor.minimize();
    await wait(1500);
    lines.push(`one window left: fills the work area with the gap, not maximized (${fmt(calc.get_frame_rect())}): ` +
        `${placed(calc, zr([0, 0, 1, 1]), false) && !calc.get_maximize_flags()}`);
    editor.unminimize();
    editor.activate(global.get_current_time());
    await wait(1500);
    lines.push(`unminimized: side by side again: ${sideBySide()}`);
    out();

    // Super+arrows swap with the neighbor
    const seat = global.stage.context.get_backend().get_default_seat();
    const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const key = async keyval => {
        const t = () => GLib.get_monotonic_time();
        keyboard.notify_keyval(t(), Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
        await wait(50);
        keyboard.notify_keyval(t(), keyval, Clutter.KeyState.PRESSED);
        keyboard.notify_keyval(t(), keyval, Clutter.KeyState.RELEASED);
        await wait(50);
        keyboard.notify_keyval(t(), Clutter.KEY_Super_L, Clutter.KeyState.RELEASED);
        await wait(1200);
    };
    const editorLeft = () => placed(editor, left);
    const wasLeft = editorLeft();
    await key(wasLeft ? Clutter.KEY_Right : Clutter.KEY_Left);
    lines.push(`Super+arrow: the editor swapped with the calculator (${wasLeft} → ${editorLeft()}): ${editorLeft() !== wasLeft && sideBySide()}`);
    out();

    // Drag onto the other window: swapped back
    const other = editorLeft() ? right : left;
    let target = null;
    await dragWindow(tiling, editor, other.x + other.width / 2, other.y + other.height / 2, move, pointer, {
        beforeRelease: async () => {
            target = tiling._preview.rect && {...tiling._preview.rect};
            await shoot('autotile-drag');
        },
    });
    lines.push(`dragged onto the calculator: preview on it (${target && fmt(target)}), swapped (${editorLeft()}): ` +
        `${Boolean(target) && closeTo(target.x, other.x) && editorLeft() === (other === left) && sideBySide()}`);
    out();

    // Resizing the left window moves the split line, and it stays there
    const leftWin = editorLeft() ? editor : calc;
    const rightWin = leftWin === editor ? calc : editor;
    const start = leftWin.get_frame_rect();
    move(start.x + start.width + 4, start.y + Math.round(start.height / 2));
    await wait(400);
    pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
    await wait(150);
    for (let i = 1; i <= 20; i++) {
        move(start.x + start.width + 4 + i * 5, start.y + Math.round(start.height / 2));
        await wait(40);
    }
    await wait(400);
    pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
    await wait(1200);
    tiling.auto.relayout();
    await wait(1200);
    const grown = leftWin.get_frame_rect();
    const pushed = rightWin.get_frame_rect();
    lines.push(`resized: the split line moved (${start.width} → ${grown.width}) and stays after a new layout, the neighbor follows (x ${pushed.x}): ` +
        `${grown.width > start.width + 50 && closeTo(pushed.x, grown.x + grown.width + gap, 4)}`);
    out();

    // Super+Y: floating again
    await key(Clutter.KEY_y);
    lines.push(`Super+Y: floating (${settings.get_string('tiling-mode')}), icon ${iconName()}: ` +
        `${settings.get_string('tiling-mode') === 'floating' && !tiling.auto && iconName().includes('floating')}`);
    settings.reset('tiling-mode');
    out();
}

// Media controls: a fake MPRIS player on the session bus (same calls as a real one)
const MPRIS_XML = `<node>
  <interface name="org.mpris.MediaPlayer2">
    <method name="Raise"/><method name="Quit"/>
    <property name="CanRaise" type="b" access="read"/><property name="CanQuit" type="b" access="read"/>
    <property name="Identity" type="s" access="read"/><property name="DesktopEntry" type="s" access="read"/>
  </interface>
  <interface name="org.mpris.MediaPlayer2.Player">
    <method name="Next"/><method name="Previous"/><method name="Pause"/><method name="PlayPause"/>
    <method name="Stop"/><method name="Play"/>
    <method name="Seek"><arg direction="in" type="x" name="Offset"/></method>
    <method name="SetPosition"><arg direction="in" type="o" name="TrackId"/><arg direction="in" type="x" name="Position"/></method>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="Metadata" type="a{sv}" access="read"/>
    <property name="Position" type="x" access="read"/>
    <property name="CanGoNext" type="b" access="read"/><property name="CanGoPrevious" type="b" access="read"/>
    <property name="CanPlay" type="b" access="read"/><property name="CanPause" type="b" access="read"/>
    <property name="CanSeek" type="b" access="read"/><property name="CanControl" type="b" access="read"/>
    <property name="Shuffle" type="b" access="readwrite"/><property name="LoopStatus" type="s" access="readwrite"/>
    <property name="Volume" type="d" access="readwrite"/>
  </interface>
</node>`;

class FakePlayer {
    // late: takes its bus name first and exports its objects a second later, then only announces
    // what changes (seen with a Java player: GNOME's own list never shows it)
    constructor(name, identity, tracks, cover, {late = false} = {}) {
        this.calls = [];
        this.shuffle = false;
        this.loop = 'None';
        this.volume = 0.8;
        this.status = 'Playing';
        this.track = 0;
        this.position = 42000000;
        this.tracks = tracks;
        this.cover = cover;
        this.identity = identity;
        this._root = Gio.DBusExportedObject.wrapJSObject(MPRIS_XML.replace(/<interface name="org.mpris.MediaPlayer2.Player">[\s\S]*<\/interface>\n/, ''), this);
        this._player = Gio.DBusExportedObject.wrapJSObject(MPRIS_XML.replace(/<interface name="org.mpris.MediaPlayer2">[\s\S]*?<\/interface>\n/, ''), this);
        // Its own connection, like a real player in its own process
        this._bus = Gio.DBusConnection.new_for_address_sync(
            Gio.dbus_address_get_for_bus_sync(Gio.BusType.SESSION, null),
            Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION, null, null);
        const exportObjects = () => {
            this._root.export(this._bus, '/org/mpris/MediaPlayer2');
            this._player.export(this._bus, '/org/mpris/MediaPlayer2');
        };
        if (!late)
            exportObjects();
        this._owner = Gio.bus_own_name_on_connection(this._bus, `org.mpris.MediaPlayer2.${name}`,
            Gio.BusNameOwnerFlags.NONE, null, null);
        if (late) {
            this.status = 'Paused';
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
                exportObjects();
                this.status = 'Playing';
                this._changed('PlaybackStatus', 'Metadata');
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    get CanRaise() { return false; }
    get CanQuit() { return false; }
    get Identity() { return this.identity; }
    get DesktopEntry() { return ''; }
    get PlaybackStatus() { return this.status; }
    get Position() { return this.position; }
    get CanGoNext() { return true; }
    get CanGoPrevious() { return true; }
    get CanPlay() { return true; }
    get CanPause() { return true; }
    get CanSeek() { return true; }
    get CanControl() { return true; }
    get Shuffle() { return this.shuffle; }
    set Shuffle(v) { this.shuffle = v; this.calls.push(`Shuffle ${v}`); this._changed('Shuffle'); }
    get LoopStatus() { return this.loop; }
    set LoopStatus(v) { this.loop = v; this.calls.push(`LoopStatus ${v}`); this._changed('LoopStatus'); }
    get Volume() { return this.volume; }
    set Volume(v) { this.volume = v; this.calls.push(`Volume ${v.toFixed(2)}`); this._changed('Volume'); }
    get Metadata() {
        const [title, artist] = this.tracks[this.track];
        return {
            'mpris:trackid': new GLib.Variant('o', `/test/track${this.track}`),
            'xesam:title': new GLib.Variant('s', title),
            'xesam:artist': new GLib.Variant('as', [artist]),
            'xesam:album': new GLib.Variant('s', 'Test Album'),
            'mpris:artUrl': new GLib.Variant('s', this.cover),
            'mpris:length': new GLib.Variant('x', 200000000),
        };
    }

    _changed(...props) {
        const values = {};
        for (const prop of props)
            values[prop] = prop === 'Metadata' ? new GLib.Variant('a{sv}', this.Metadata)
                : new GLib.Variant({PlaybackStatus: 's', LoopStatus: 's', Volume: 'd'}[prop] ?? 'b', this[prop]);
        for (const prop of props)
            this._player.emit_property_changed(prop, values[prop]);
    }

    Raise() {}
    Quit() {}
    PlayPause() {
        this.calls.push('PlayPause');
        this.status = this.status === 'Playing' ? 'Paused' : 'Playing';
        this._changed('PlaybackStatus');
    }
    Play() { this.status = 'Playing'; this._changed('PlaybackStatus'); }
    Pause() { this.status = 'Paused'; this._changed('PlaybackStatus'); }
    Stop() { this.status = 'Stopped'; this._changed('PlaybackStatus'); }
    Next() {
        this.calls.push('Next');
        this.track = (this.track + 1) % this.tracks.length;
        this._changed('Metadata');
    }
    Previous() { this.calls.push('Previous'); }
    Seek() {}
    SetPosition(trackId, position) {
        this.calls.push(`SetPosition ${trackId} ${position}`);
        this.position = position;
    }

    close() {
        Gio.bus_unown_name(this._owner);
        this._root.unexport();
        this._player.unexport();
        this._bus.close_sync(null);
    }
}

async function testMedia(ext, move, pointer) {
    const settings = ext._settings;
    const lines = [];
    const out = () => GLib.file_set_contents(`${OUT}/media.txt`, lines.join('\n') + '\n');
    const click = async actor => {
        const [x, y] = actor.get_transformed_position();
        move(Math.round(x + actor.width / 2), Math.round(y + actor.height / 2));
        await wait(300);
        pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
        await wait(60);
        pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
        await wait(700);
    };
    const media = ext._media;
    const indicator = () => media?.indicator;
    lines.push(`nothing playing: no chip (${indicator()?.visible}): ${Boolean(indicator()) && !indicator().visible}`);

    const cover = ['/usr/share/icons/hicolor/256x256/apps/firefox.png', '/usr/share/pixmaps/archlinux-logo.png']
        .find(p => GLib.file_test(p, GLib.FileTest.EXISTS));
    const player = new FakePlayer('materialtest', 'Test Player',
        [['A rather long song title for the chip', 'First Artist'], ['Second song', 'Second Artist']],
        cover ? GLib.filename_to_uri(cover, null) : '');
    await wait(2500);
    const ind = indicator();
    const center = Main.panel._centerBox.get_children();
    const clockAt = center.indexOf(Main.panel.statusArea.dateMenu.container);
    lines.push(`playing: chip after the clock (${center.indexOf(ind.container)} after ${clockAt}), title "${ind._chipTitle.text}", pause icon: ` +
        `${ind.visible && center.indexOf(ind.container) === clockAt + 1 && ind._chipTitle.text.startsWith('A rather') && ind._chipPlay.child.icon_name === 'media-playback-pause-symbolic'}`);
    lines.push(`cover in the chip (${ind._chipCover.style}): ${Boolean(cover) && (ind._chipCover.style ?? '').includes('background-image')}`);
    await shoot('media-chip');
    out();

    // Play/pause from the chip, without opening the menu
    await click(ind._chipPlay);
    lines.push(`chip button: paused (${player.status}, ${player.calls.join(',')}), play icon, menu closed (${ind.menu.isOpen}): ` +
        `${player.status === 'Paused' && ind._chipPlay.child.icon_name === 'media-playback-start-symbolic' && !ind.menu.isOpen}`);
    out();

    lines.push(`chip: "${ind._chipTitle.text}" "${ind._chipArtist.text}", previous / play-pause / next: ` +
        `${ind._chipArtist.text === '· First Artist' && [ind._chipPrev, ind._chipPlay, ind._chipNext].every(b => b.visible && b.reactive)}`);
    out();

    // Menu: cover, title, artist, progress
    await click(ind._chipTitle);
    await wait(1500);
    lines.push(`menu: open (${ind.menu.isOpen}), "${ind._title.text}" by "${ind._artist.text}" on "${ind._album.text}", ${ind._elapsed.text} / ${ind._length.text}, slider ${ind._slider.value.toFixed(2)}: ` +
        `${ind.menu.isOpen && ind._artist.text === 'First Artist' && ind._album.text === 'Test Album' && ind._elapsed.text === '0:42' && ind._length.text === '-2:38' && Math.abs(ind._slider.value - 0.21) < 0.01}`);
    lines.push(`big cover: ${(ind._art.style ?? '').includes('background-image')}`);
    lines.push(`card in the cover's colors (${ind.menu.box.style}; play ${ind._play.style}): ` +
        `${(ind.menu.box.style ?? '').includes('background-color: rgb(') && (ind._play.style ?? '').includes('background-color: rgb(')}`);
    await shoot('media-menu');

    // Shuffle, repeat (none → playlist → track), volume
    await click(ind._shuffle);
    await click(ind._repeat);
    await click(ind._repeat);
    await wait(500);
    lines.push(`shuffle on (${player.shuffle}, ${ind._shuffle.checked}), repeat one track (${player.loop}, ${ind._repeat.child.icon_name}): ` +
        `${player.shuffle && ind._shuffle.checked && player.loop === 'Track' && ind._repeat.child.icon_name === 'media-playlist-repeat-song-symbolic'}`);
    const [vx, vy] = ind._volume.get_transformed_position();
    move(Math.round(vx + ind._volume.width * 0.25), Math.round(vy + ind._volume.height / 2));
    await wait(300);
    pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
    await wait(60);
    pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
    await wait(600);
    lines.push(`volume: shown at 0.80 first, a click at a quarter of the slider (${player.volume.toFixed(2)}): ${player.volume > 0.1 && player.volume < 0.4}`);

    // Lyrics (the search is replaced: no network in the checks): the line being sung, a click on another
    ind._lyrics.find = async () => ({synced: [
        {time: 0, text: 'Line one'}, {time: 30000000, text: 'Line two'},
        {time: 40000000, text: 'Line three'}, {time: 60000000, text: 'Line four'}, {time: 90000000, text: 'Line five'}]});
    await click(ind._lyricsButton);
    await wait(1200);
    const current = () => ind._lines.findIndex(l => l.button.has_style_pseudo_class('checked'));
    lines.push(`lyrics on (${settings.get_boolean('panel-media-lyrics')}): ${ind._lines.length} lines, the one at 0:42 highlighted (${current()}): ` +
        `${ind._lyricsView.visible && ind._lines.length === 5 && current() === 2}`);
    await shoot('media-lyrics');
    await click(ind._lines[3].button);
    await wait(800);
    lines.push(`click on a line: seek there (${player.calls.filter(c => c.startsWith('SetPosition')).at(-1)}), highlighted (${current()}): ` +
        `${player.position === 60000000 && current() === 3}`);
    settings.reset('panel-media-lyrics');
    await wait(400);
    await click(ind._play);
    lines.push(`play from the menu: playing again (${player.status}): ${player.status === 'Playing'}`);
    await click(ind._next);
    await wait(500);
    lines.push(`next: "${ind._title.text}" in the menu and the chip: ${ind._title.text === 'Second song' && ind._chipTitle.text === 'Second song'}`);
    // Next from the chip, menu closed: the menu does not open
    ind.menu.close(false);
    await wait(400);
    await click(ind._chipNext);
    await wait(500);
    lines.push(`next from the chip: "${ind._chipTitle.text}", menu closed (${ind.menu.isOpen}): ${ind._chipTitle.text === 'A rather long song title for the chip' && !ind.menu.isOpen}`);
    await click(ind._chipTitle);
    await wait(800);
    // Seek: a click halfway along the slider
    const [sx, sy] = ind._slider.get_transformed_position();
    move(Math.round(sx + ind._slider.width / 2), Math.round(sy + ind._slider.height / 2));
    await wait(300);
    pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
    await wait(60);
    pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
    await wait(800);
    const seek = player.calls.filter(c => c.startsWith('SetPosition')).at(-1);
    const seekPos = seek ? Number(seek.split(' ')[2]) : -1;
    lines.push(`seek halfway (${seek}): ${Boolean(seek) && seek.includes(`/test/track${player.track}`) && Math.abs(seekPos - 100000000) < 15000000}`);
    out();

    // A second player: both offered in the menu
    const other = new FakePlayer('materialtest2', 'Other Player', [['Other song', 'Other Artist']], '');
    await wait(2500);
    lines.push(`second player: ${ind._players.get_n_children()} players in the menu, the last one that started first ("${ind._title.text}"): ` +
        `${ind._players.visible && ind._players.get_n_children() === 2}`);
    await shoot('media-players');
    ind.menu.close(false);
    await wait(400);
    other.close();
    await wait(1500);

    // A player that exports its objects after taking its name
    player.Pause();
    await wait(800);
    const late = new FakePlayer('materiallate', 'Late Player', [['Late song', 'Late Artist']], '', {late: true});
    await wait(3000);
    const known = ind._order.some(p => p.trackTitle === 'Late song');
    lines.push(`player exporting its objects late: found (${known}), shown as it started playing ("${ind._chipTitle.text}"): ${known && ind.visible && ind._chipTitle.text === 'Late song'}`);
    late.close();
    await wait(1500);

    // Setting off: gone
    settings.set_boolean('panel-media', false);
    await wait(500);
    lines.push(`setting off: chip removed: ${!media.indicator && !Main.panel.statusArea.materialMedia}`);
    settings.reset('panel-media');
    await wait(500);
    player.close();
    await wait(2000);
    lines.push(`setting on, player gone: no chip (${media.indicator?.visible}): ${Boolean(media.indicator) && !media.indicator.visible}`);
    out();
}

// Dock with too many apps: the icons shrink between the launcher and the quick settings
async function testDockFit(ext) {
    const dock = ext._dock;
    const lines = [];
    const out = () => GLib.file_set_contents(`${OUT}/dockfit.txt`, lines.join('\n') + '\n');
    const saved = global.settings.get_strv('favorite-apps');
    const set = dock.iconSize;
    const edges = () => {
        const visible = dock.icons().filter(i => i.visible);
        const [fx] = visible[0].get_transformed_position();
        const [lx] = visible.at(-1).get_transformed_position();
        const sides = dock.bar.get_children().filter(c => c !== dock._box && c.visible);
        const left = Math.max(...sides.filter(c => c.x < dock.bar.width / 2).map(c => c.get_transformed_position()[0] + c.width));
        const right = Math.min(...sides.filter(c => c.x >= dock.bar.width / 2).map(c => c.get_transformed_position()[0]));
        return {first: Math.round(fx), last: Math.round(lx + visible.at(-1).width), left: Math.round(left), right: Math.round(right), count: visible.length};
    };
    const many = Shell.AppSystem.get_default().get_installed()
        .filter(info => info.should_show()).map(info => info.get_id())
        .filter(id => Shell.AppSystem.get_default().lookup_app(id)).slice(0, 34);
    global.settings.set_strv('favorite-apps', many);
    await wait(2500);
    let e = edges();
    await shoot('dock-many');
    lines.push(`${e.count} apps: icons ${dock.appIconSize} px (set ${set}), ${dock.appIconPadding} px around, cut ${dock._box.clip_to_allocation}, between the launcher (${e.left} ≤ ${e.first}) and the quick settings (${e.last} ≤ ${e.right}): ` +
        `${dock.appIconSize < set && e.first >= e.left && e.last <= e.right}`);
    out();
    // A number that fits by shrinking the icons only
    global.settings.set_strv('favorite-apps', many.slice(0, 24));
    await wait(2500);
    e = edges();
    await shoot('dock-24');
    lines.push(`${e.count} apps: icons ${dock.appIconSize} px, ${dock.appIconPadding} px around (set ${dock.iconPadding}), fits (${e.left} ≤ ${e.first}, ${e.last} ≤ ${e.right}): ` +
        `${dock.appIconSize < set && dock.appIconPadding === dock.iconPadding && e.first >= e.left && e.last <= e.right}`);
    global.settings.set_strv('favorite-apps', many.slice(0, 5));
    await wait(1500);
    lines.push(`back to 5 apps: icons ${dock.appIconSize} px again: ${dock.appIconSize === set && dock.appIconPadding === dock.iconPadding && !dock._box.clip_to_allocation}`);
    // A new app grows in: its room opens and it scales up from its center
    {
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        const animations = iface.get_boolean('enable-animations');
        iface.set_boolean('enable-animations', true);
        const before = dock.icons().filter(i => i.visible).map(i => i);
        global.settings.set_strv('favorite-apps', many.slice(0, 6));
        await wait(90);
        const icon = dock.icons().find(i => !before.includes(i));
        const mid = icon ? [Math.round(icon.width), icon.scale_x.toFixed(2), icon.opacity] : [];
        await wait(700);
        const full = icon ? [Math.round(icon.width), icon.scale_x, icon.opacity, icon.natural_width_set] : [];
        await shoot('dock-arrived');
        lines.push(`new icon grows in: halfway ${mid} (width, scale, opacity), then ${full}: ` +
            `${Boolean(icon) && mid[0] > 0 && mid[0] < full[0] && mid[1] < 1 && mid[2] < 255 && full[1] === 1 && full[2] === 255 && !full[3]}`);
        // … and shrinks out when it goes, its room closing; the others stay in order
        global.settings.set_strv('favorite-apps', many.slice(0, 5));
        await wait(80);
        const leaving = icon ? [icon.get_parent() === dock._box, Math.round(icon.width), icon.scale_x.toFixed(2), icon.opacity] : [];
        const counted = dock.icons().includes(icon);
        await wait(600);
        const gone = !dock._box.get_children().includes(icon);
        const order = dock._box.get_children().slice(0, 5).map(c => c.app?.get_id()).join() === many.slice(0, 5).join();
        iface.set_boolean('enable-animations', animations);
        lines.push(`icon leaving: halfway ${leaving} (in the row, width, scale, opacity), counted ${counted}, then gone ${gone}, order kept ${order}: ` +
            `${leaving[0] && leaving[1] > 0 && leaving[1] < full[0] && leaving[2] < 1 && leaving[3] < 255 && !counted && gone && order}`);
    }
    global.settings.set_strv('favorite-apps', saved);
    await wait(1000);
    out();
}

async function run() {
    try {
        // Virtual pointer. Absolute motion gets lost without a screen, and large jumps off the
        // screen are ignored: move relatively from the current position.
        const seat = global.stage.context.get_backend().get_default_seat();
        const pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        const move = (x, y) => {
            const [px, py] = global.get_pointer();
            pointer.notify_relative_motion(GLib.get_monotonic_time(), x - px, y - py);
        };
        // The pointer starts at 0,0, on the hot corner that opens the overview
        await wait(1000);
        move(800, 500);
        await wait(1000);
        Main.overview.hide();
        await wait(1000);
        for (const id of APPS)
            Shell.AppSystem.get_default().lookup_app(id)?.activate();
        await wait(5000);
        // PREVIEW_SHELL_ONLY=tiling: only the tiling checks
        // PREVIEW_SHELL_ONLY=drag: a window dragged floating, then maximized, shot halfway
        // (to compare with other extensions: PREVIEW_SHELL_EXTRA, PREVIEW_SHELL_NO_MATERIAL)
        if (GLib.getenv('PREVIEW_SHELL_ONLY') === 'drag') {
            new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).set_boolean('enable-animations', true);
            const win = Shell.AppSystem.get_default().lookup_app(APPS[1])?.get_windows()[0];
            const grabbed = {get _drag() {
                return global.display.is_grabbed();
            }};
            const trace = [`extensions: ${Main.extensionManager.getUuids().filter(u => Main.extensionManager.lookup(u)?.state === 1)}`];
            for (const [name, prep] of [['floating', () => win.move_frame(true, 800, 200)], ['maximized', () => win.maximize()]]) {
                win.activate(global.get_current_time());
                prep();
                await wait(1500);
                await dragWindow(grabbed, win, 700, 500, move, pointer, {during: async i => {
                    if (i === 18) {
                        await shoot(`drag-${name}`);
                        const f = win.get_frame_rect();
                        const a = win.get_compositor_private();
                        trace.push(`${name}: frame ${f.x},${f.y} ${f.width}x${f.height} actor scale ${a.scale_x.toFixed(2)} translation ${a.translation_x},${a.translation_y} effects ${a.get_effects().map(e => e.constructor.name)}`);
                    }
                }});
            }
            GLib.file_set_contents(`${OUT}/drag-compare.txt`, trace.join('\n'));
            GLib.file_set_contents(`${OUT}/done`, 'ok');
            return;
        }
        // PREVIEW_SHELL_ONLY=alttab: the deck, shot open, shuffling, and after two more Tabs
        if (GLib.getenv('PREVIEW_SHELL_ONLY') === 'alttab') {
            new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).set_boolean('enable-animations', true);
            const seat = global.stage.context.get_backend().get_default_seat();
            const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
            const key = (keyval, pressed) => keyboard.notify_keyval(GLib.get_monotonic_time(), keyval,
                pressed ? Clutter.KeyState.PRESSED : Clutter.KeyState.RELEASED);
            const tab = () => {
                key(Clutter.KEY_Tab, true);
                key(Clutter.KEY_Tab, false);
            };
            const trace = [];
            key(Clutter.KEY_Alt_L, true);
            await wait(100);
            tab();
            await wait(800);
            const list = Main.uiGroup.get_children().map(c => c._switcherList).find(Boolean);
            const state = () => `front ${list._highlighted}/${list._items.length}, stack ${list._cards.get_children().map(c => list._items.indexOf(c))}, scales ${list._items.map(i => i.scale_x.toFixed(2))}`;
            trace.push(`open: ${state()}`);
            await shoot('alttab-open');
            tab();
            await wait(150);
            await shoot('alttab-sliding');
            trace.push(`sliding: ${state()}`);
            await wait(500);
            tab();
            await wait(600);
            trace.push(`after two Tabs: ${state()}`);
            await shoot('alttab-third');
            key(Clutter.KEY_Alt_L, false);
            await wait(600);
            trace.push(`released: focus ${global.display.focus_window?.get_title()}`);
            GLib.file_set_contents(`${OUT}/alttab.txt`, trace.join('\n'));
            GLib.file_set_contents(`${OUT}/done`, 'ok');
            return;
        }
        if (GLib.getenv('PREVIEW_SHELL_ONLY') === 'dock') {
            await testDockFit(Main.extensionManager.lookup('material-gnome@radinux.local').stateObj, move);
            GLib.file_set_contents(`${OUT}/done`, 'ok');
            return;
        }
        if (GLib.getenv('PREVIEW_SHELL_ONLY') === 'media') {
            await testMedia(Main.extensionManager.lookup('material-gnome@radinux.local').stateObj, move, pointer);
            GLib.file_set_contents(`${OUT}/done`, 'ok');
            return;
        }
        if (GLib.getenv('PREVIEW_SHELL_ONLY') === 'tiling') {
            await testTiling(Main.extensionManager.lookup('material-gnome@radinux.local').stateObj, move, pointer);
            GLib.file_set_contents(`${OUT}/done`, 'ok');
            return;
        }
        if (GLib.getenv('PREVIEW_SHELL_SCREENSHOTS') === '1') {
            await screenshots(move);
            GLib.file_set_contents(`${OUT}/done`, 'ok');
            return;
        }
        await shoot('desktop');
        const dock = Main.extensionManager.lookup('material-gnome@radinux.local')?.stateObj?._dock;
        const icon = dock?.icons().find(i => i.app.get_id() === APPS[0]);
        if (icon) {
            const [ix, iy] = icon.get_transformed_position();
            const [iw, ih] = icon.get_transformed_size();
            move(ix + iw / 2, iy + ih / 2);
            await wait(800);
            await shoot('previews');
            const box = dock.previews.actor;
            const [, by] = box.get_transformed_position();
            const opened = box.visible;
            move(ix + iw / 2, by + 30);
            await wait(600);
            const stillOpen = box.visible;
            move(100, 400);
            await wait(600);
            GLib.file_set_contents(`${OUT}/hover.txt`,
                `bubble open when hovering the icon: ${opened}\n` +
                `bubble still open when moving over it: ${stillOpen}\n` +
                `bubble closed after leaving: ${!box.visible}\n`);
            dock.previews.close();
        }
        // Thumbnails clone the window's surfaces, also with Blur my Shell's application blur
        // (PREVIEW_SHELL_BLUR=1): it puts its own actor below the surfaces, in the window actor
        if (icon) {
            const bms = Main.extensionManager.lookup('blur-my-shell@aunetx');
            const appBlur = bms?.state === 1
                ? bms.stateObj.getSettings('org.gnome.shell.extensions.blur-my-shell.applications') : null;
            if (appBlur) {
                appBlur.set_boolean('blur', true);
                appBlur.set_boolean('enable-all', true);
                await wait(1000);
            }
            dock.previews._open(icon);
            await wait(800);
            await shoot('previews-app-blur');
            const clones = [];
            const findClones = a => a.get_children().forEach(c => c instanceof Clutter.Clone ? clones.push(c) : findClones(c));
            findClones(dock.previews.actor);
            const typeName = a => a ? GObject.type_name(a.constructor.$gtype) : 'none';
            const sources = clones.map(c => typeName(c.source));
            const children = icon.app.get_windows()[0]?.get_compositor_private()?.get_children().map(typeName) ?? [];
            dock.previews.close();
            if (appBlur) {
                appBlur.reset('blur');
                appBlur.reset('enable-all');
                await wait(500);
            }
            GLib.file_set_contents(`${OUT}/hover.txt`, GLib.file_get_contents(`${OUT}/hover.txt`)[1].toString() +
                `thumbnails clone the window surfaces (application blur ${Boolean(appBlur)}, window actor [${children}], sources [${sources}]): ` +
                `${clones.length > 0 && sources.every(n => n.startsWith('MetaSurface'))}\n`);
        }
        // Right click on the dock's background: the menu (settings, Extensions app) opens above it;
        // on an icon, the icon's own menu instead
        if (dock) {
            const [bx, by] = dock.bar.get_transformed_position();
            const [bw, bh] = dock.bar.get_transformed_size();
            const rightClick = async (x, y) => {
                move(x, y);
                await wait(400);
                pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_SECONDARY, Clutter.ButtonState.PRESSED);
                await wait(50);
                pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_SECONDARY, Clutter.ButtonState.RELEASED);
                await wait(600);
            };
            // Background: between the launcher and the first icon
            const first = dock.icons()[0];
            const [fx] = first.get_transformed_position();
            await rightClick(Math.round((bx + 60 + fx) / 2), Math.round(by + bh / 2));
            const menu = dock._menu;
            const opened = menu.isOpen;
            const [, my] = menu.actor.get_transformed_position();
            const above = my + menu.actor.height <= by + 1;
            const labels = menu._getMenuItems().filter(i => i.visible).map(i => i.label.text);
            await shoot('dock-menu');
            menu.close(false);
            await wait(300);
            // An icon: its own menu, not ours
            const [ix2, iy2] = first.get_transformed_position();
            await rightClick(ix2 + first.width / 2, iy2 + first.height / 2);
            const iconMenu = Boolean(first._menu?.isOpen) && !menu.isOpen;
            first._menu?.close(false);
            await wait(300);
            move(100, 400);
            await wait(300);
            GLib.file_set_contents(`${OUT}/hover.txt`, GLib.file_get_contents(`${OUT}/hover.txt`)[1].toString() +
                `right click on the dock: menu open (${opened}) above the dock (${above}), items [${labels}]: ${opened && above && labels.length >= 1}\n` +
                `right click on an icon: the icon's menu, not the dock's: ${iconMenu}\n`);
        }
        // Separate workspaces: on an empty workspace, no running app outside the favorites and no dot;
        // a click on a running app opens a new window there instead of going back
        if (dock) {
            const wm = global.workspace_manager;
            const home = wm.get_active_workspace();
            const ext = Main.extensionManager.lookup('material-gnome@radinux.local');
            const extSettings = ext.stateObj._settings;
            const running = () => dock.icons().filter(i => i.app.state === Shell.AppState.RUNNING);
            const dots = () => dock.icons().filter(i => i._dot.visible).length;
            const beforeIcons = dock.icons().length, beforeDots = dots();
            // A running app that can open windows, pinned for the test: still in the dock on the
            // empty workspace
            const savedFavorites = global.settings.get_strv('favorite-apps');
            const app = running().find(i => i.app.can_open_new_window())?.app;
            if (app && !savedFavorites.includes(app.get_id()))
                global.settings.set_strv('favorite-apps', [...savedFavorites, app.get_id()]);
            await wait(300);
            const favorites = global.settings.get_strv('favorite-apps');
            extSettings.set_boolean('dock-isolate-workspaces', true);
            await wait(300);
            const empty = wm.get_workspace_by_index(wm.n_workspaces - 1);
            empty.activate(global.get_current_time());
            await wait(800);
            const strangers = dock.icons().filter(i => !favorites.includes(i.app.get_id()));
            const isoDots = dots();
            await shoot('dock-isolated');
            const windowsBefore = app?.get_windows().length ?? 0;
            const appIcon = dock.icons().find(i => i.app === app);
            appIcon?.activate(Clutter.BUTTON_PRIMARY);
            await wait(2500);
            const here = app ? app.get_windows().filter(w => w.get_workspace() === wm.get_active_workspace()) : [];
            const stayed = wm.get_active_workspace() !== home;
            const newDot = Boolean(appIcon?._dot.visible);
            for (const w of here)
                w.delete(global.get_current_time());
            await wait(800);
            home.activate(global.get_current_time());
            await wait(800);
            extSettings.reset('dock-isolate-workspaces');
            global.settings.set_strv('favorite-apps', savedFavorites);
            await wait(500);
            const backIcons = dock.icons().length, backDots = dots();
            GLib.file_set_contents(`${OUT}/hover.txt`, GLib.file_get_contents(`${OUT}/hover.txt`)[1].toString() +
                `separate workspaces: empty workspace without running apps outside the favorites (${strangers.length}) nor dots (${isoDots}): ${strangers.length === 0 && isoDots === 0}\n` +
                `separate workspaces: click on ${app?.get_id()} (${windowsBefore} windows elsewhere) opens one here (${here.length}), stays (${stayed}), dot (${newDot}): ${here.length === 1 && stayed && newDot}\n` +
                `separate workspaces: back home, ${backIcons}/${beforeIcons} icons and ${backDots}/${beforeDots} dots: ${backIcons === beforeIcons && backDots === beforeDots}\n`);
        }
        // Long title (Text Editor): the bubble keeps the thumbnail width
        const editor = dock?.icons().find(i => i.app.get_id() === APPS[1]);
        if (editor) {
            dock.previews._open(editor);
            await wait(800);
            await shoot('preview-long-title');
            const item = dock.previews.actor.get_first_child();
            const thumb = item.get_child().get_last_child();
            const title = item.get_child().get_first_child().get_first_child();
            GLib.file_set_contents(`${OUT}/hover.txt`, GLib.file_get_contents(`${OUT}/hover.txt`)[1].toString() +
                `long title "${title.text}": preview ${Math.round(item.width)} px for a ${Math.round(thumb.width)} px thumbnail: ${item.width <= thumb.width + 40}\n`);
            dock.previews.close();
        }
        const noWin = dock?.icons().find(i => i.app.state === Shell.AppState.STOPPED);
        if (noWin) {
            dock.previews._open(noWin);
            await wait(800);
            await shoot('name');
            dock.previews.close();
        }
        if (dock) {
            dock._launcher.emit('clicked', 1);
            await wait(1500);
            await shoot('grid');
            const apps = Main.overview.visible && Main.overview.dash.showAppsButton.checked;
            dock._launcher.emit('clicked', 1);
            await wait(1500);
            GLib.file_set_contents(`${OUT}/launcher.txt`,
                `grid opened by the launcher: ${apps}\nclosed on the 2nd click: ${!Main.overview.visible}\n`);
        }
        if (dock)
            await testDrag(dock, move, pointer);
        const ext = Main.extensionManager.lookup('material-gnome@radinux.local')?.stateObj;
        if (ext?._dock)
            await testSettings(ext, move);
        // The extension was disabled and enabled again by testSettings: its new instance
        const fresh = Main.extensionManager.lookup('material-gnome@radinux.local')?.stateObj;
        if (fresh)
            await testTiling(fresh, move, pointer);
            await testMedia(fresh, move, pointer);
            await testDockFit(fresh);
    } catch (e) {
        console.error(`[test-shell] ${e}\n${e.stack}`);
    }
    GLib.file_set_contents(`${OUT}/done`, 'ok');
}

// Once per shell: disabling Material GNOME (testSettings) makes GNOME disable and enable again
// the extensions enabled after it, this one included; the checks must not start a second time
let started = false;

export default class TestShell extends Extension {
    enable() {
        if (started)
            return;
        started = true;
        if (Main.layoutManager._startingUp)
            Main.layoutManager.connect('startup-complete', () => run());
        else
            run();
    }

    disable() {}
}
