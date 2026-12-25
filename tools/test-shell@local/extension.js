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
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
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
        // Submenu open: no veil in the light style (GNOME darkens: dirty grey on light)
        if (qs.menu._dimEffect) {
            const light = St.Settings.get().color_scheme !== St.SystemColorScheme.PREFER_DARK;
            qs.menu._setDimmed(true);
            await wait(400);
            const b = qs.menu._dimEffect.brightness.red;
            await shoot('quick-settings-veil');
            qs.menu._setDimmed(false);
            await wait(400);
            lines.push(`quick settings, submenu open: brightness ${b} in the ${light ? 'light' : 'dark'} style: ${light ? b === 127 : b < 127}`);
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

    // Warm-up (warmup.js): the top bar's popups were drawn once ahead and left hidden, none open
    {
        const boxes = Object.values(Main.panel.statusArea).map(i => i?.menu?._boxPointer).filter(Boolean);
        boxes.push(ext._dock?._menu?._boxPointer);
        const actors = [...boxes, ext._dock?.previews.actor, ext._tiling?._picker?.actor, ext._tiling?._picker?._tab].filter(Boolean);
        const left = actors.filter(a => a.visible || a.opacity === 1).length;
        lines.push(`warm-up: done (${ext._warmup?._queue?.length} left), ${actors.length} popups, previews, picker hidden again (${left} not), ` +
            `no Alt+Tab deck left (${Boolean(ext._switcher?._warming)}): ` +
            `${ext._warmup?.done && left === 0 && !ext._switcher?._warming}`);
    }

    // Top bar (panel.js): the full bar behind the islands (auto: while a window is maximized)
    {
        const w = global.display.focus_window;
        const bar = ext._panel?._bar;
        const box = Main.layoutManager.panelBox;
        const geo = a => {
            const [x, y] = a.get_transformed_position();
            return [x, y, a.width, a.height].map(Math.round).join(',');
        };
        const before = {panel: geo(Main.panel), center: geo(Main.panel._centerBox), box: box.height, area: area()};
        const attached = () => Main.panel.has_style_class_name('material-attached');
        setMaximized(w, true);
        await wait(1000);
        const full = attached() && bar?.visible && bar.opacity === 255 && geo(bar) === geo(box);
        const still = geo(Main.panel) === before.panel && geo(Main.panel._centerBox) === before.center && box.height === before.box;
        lines.push(`top bar, auto, window maximized: full bar behind the islands (${bar && geo(bar)} = ${geo(box)}), islands unchanged (${geo(Main.panel._centerBox)}), panel box height unchanged (${box.height}): ${Boolean(full) && still}`);
        const ui = Main.layoutManager.uiGroup.get_children();
        const barAbove = ui.indexOf(global.window_group) < ui.indexOf(bar) && ui.indexOf(bar) < ui.indexOf(box);
        lines.push(`top bar: the full bar under the panel box, above the windows: ${barAbove}`);
        const color = a => a.get_theme_node().get_background_color();
        const islandsGone = [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox]
            .every(b => color(b).alpha === 0 && b.get_theme_node().get_background_gradient()[0] === St.GradientType.NONE);
        lines.push(`top bar: the full bar opaque (${color(bar).to_string()}), the islands not seen on it: ${color(bar).alpha === 255 && islandsGone}`);
        settings.set_string('panel-style', 'islands');
        await wait(1000);
        const islands = !attached() && !bar.visible;
        setMaximized(w, false);
        await wait(1000);
        const autoOff = !attached() && !bar.visible;
        settings.set_string('panel-style', 'full');
        await wait(1000);
        const fullAlways = attached() && bar.visible && geo(bar) === geo(box);
        settings.reset('panel-style');
        await wait(1000);
        lines.push(`top bar: style islands: no bar with a maximized window (${islands}), auto: none once restored (${autoOff}), full: a bar without one (${fullAlways}), work area unchanged (${area()}): ` +
            `${islands && autoOff && fullAlways && !attached() && area() === before.area}`);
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
        // Clock menu: no weather card, even when GNOME shows it again (weather changed)
        {
            const weather = Main.panel.statusArea.dateMenu?._weatherItem;
            const atRest = weather && !weather.visible;
            weather?.show();
            lines.push(`clock menu without weather: hidden (${atRest}), still hidden when GNOME shows it (${weather && !weather.visible}): ` +
                `${!!weather && atRest && !weather.visible}`);
            // Centered on the screen, not under the clock
            const menu = Main.panel.statusArea.dateMenu?.menu;
            menu?.open(0);
            await wait(500);
            const box = menu?._boxPointer;
            const [bx] = box?.get_transformed_position() ?? [NaN];
            const [bw] = box?.get_transformed_size() ?? [NaN];
            const monitor = Main.layoutManager.primaryMonitor;
            const middle = Math.round(bx + bw / 2), screenMiddle = Math.round(monitor.x + monitor.width / 2);
            const [cx] = Main.panel.statusArea.dateMenu.get_transformed_position();
            menu?.close(0);
            await wait(300);
            lines.push(`clock menu centered on the screen: middle ${middle} (screen ${screenMiddle}, clock at ${Math.round(cx)}): ` +
                `${Math.abs(middle - screenMiddle) <= 1}`);
        }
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
        {
            // Its backdrop: the wallpaper of each monitor, blurred (not a blur of what is drawn behind,
            // which fed on itself where only the cards were redrawn), shown; the cards' corners cut
            const popup = list?.get_parent();
            const backdrop = popup?._backdrop;
            const effect = backdrop?.get_effects().find(e => e instanceof Shell.BlurEffect);
            const walls = backdrop?.get_children().length ?? 0;
            lines.push(`Alt+Tab: backdrop the blurred wallpaper (${walls} for ${Main.layoutManager.monitors.length} monitors, opacity ${backdrop?.opacity}): ` +
                `${walls === Main.layoutManager.monitors.length && effect?.mode === Shell.BlurMode.ACTOR && backdrop.opacity === 255}`);
            const rounded = list?.icons.filter(card => card.child?.round?.enabled).length;
            lines.push(`Alt+Tab: cards with round corners in the deck (${rounded}/${list?.icons.length}): ${rounded === list?.icons.length}`);
        }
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
    const dot = ind._dot;
    lines.push(`playing: chip after the clock and a dot (${center.indexOf(dot)}, ${center.indexOf(ind.container)} after ${clockAt}; dot ${Math.round(dot.width)}x${Math.round(dot.height)} shown ${dot.visible}), title "${ind._chipTitle.text}", pause icon: ` +
        `${ind.visible && dot.visible && dot.width > 0 && center.indexOf(dot) === clockAt + 1 && center.indexOf(ind.container) === clockAt + 2 && ind._chipTitle.text.startsWith('A rather') && ind._chipPlay.child.gicon?.get_file?.().get_basename() === 'material-media-pause-symbolic.svg'}`);
    lines.push(`cover in the chip (${ind._chipCover.style}): ${Boolean(cover) && (ind._chipCover.style ?? '').includes('background-image')}`);
    await shoot('media-chip');
    out();

    // Play/pause from the chip, without opening the menu
    await click(ind._chipPlay);
    lines.push(`chip button: paused (${player.status}, ${player.calls.join(',')}), play icon, menu closed (${ind.menu.isOpen}): ` +
        `${player.status === 'Paused' && ind._chipPlay.child.gicon?.get_file?.().get_basename() === 'material-media-play-symbolic.svg' && !ind.menu.isOpen}`);
    out();

    lines.push(`chip: "${ind._chipTitle.text}", previous / play-pause / next: ` +
        `${ind._chipTitle.text === 'A rather long song title for the chip · First Artist' && [ind._chipPrev, ind._chipPlay, ind._chipNext].every(b => b.visible && b.reactive)}`);
    // The part played fills the chip from behind the cover (0:42 of 3:20), in the cover's colors
    const fill = ind._chipFill;
    const fillStart = ind._chipCover.x * 2 + ind._chipCover.width;
    const fillWanted = fillStart + 42 / 200 * (ind._chipFrame.width - fillStart);
    lines.push(`chip progress: ${Math.round(fill.width)} px of ${ind._chipFrame.width} (~${Math.round(fillWanted)}), full height ${fill.height}/${ind._chipFrame.height} at x ${fill.x}, ` +
        `cover colors (${ind.style}): ${fill.visible && Math.abs(fill.width - fillWanted) < 12 && fill.height === ind._chipFrame.height && fill.x === 0 && (ind.style ?? '').includes('background-color')}`);
    out();

    // The chip's buttons light up under the pointer (in the cover's colors), spaced apart
    {
        const [nx, ny] = ind._chipNext.get_transformed_position();
        move(Math.round(nx + ind._chipNext.width / 2), Math.round(ny + ind._chipNext.height / 2));
        await wait(400);
        const hovered = {hover: ind._chipNext.hover, style: ind._chipNext.style};
        const [px] = ind._chipPlay.get_transformed_position();
        const [pvx] = ind._chipPrev.get_transformed_position();
        const gap = Math.round(px - (pvx + ind._chipPrev.width));
        await shoot('media-chip-hover');
        move(800, 500);
        await wait(400);
        lines.push(`chip button under the pointer lit (${hovered.style}), then not (${ind._chipNext.style}), ${gap} px between buttons: ` +
            `${hovered.hover && hovered.style.includes('background-color') && !ind._chipNext.style.includes('background-color') && gap >= 8}`);
    }
    out();

    // Popups unfold from their button (animations on): media menu and quick settings
    {
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        const animations = iface.get_boolean('enable-animations');
        iface.set_boolean('enable-animations', true);
        await wait(300);
        for (const [name, menu, source] of [['media', ind.menu, ind], ['quick settings', Main.panel.statusArea.quickSettings.menu, Main.panel.statusArea.quickSettings]]) {
            const box = menu._boxPointer;
            menu.toggle();
            await wait(90);
            const early = {scale: box.scale_x, opacity: box.opacity};
            const {x: px, y: py} = box.pivot_point;
            const real = box._sourceActor ?? source;
            const [sx, sy] = real.get_transformed_position();
            const {x1, y1, x2, y2} = box.get_allocation_box(); // (the box is scaled: not its transformed place)
            const pivotAt = [Math.round(x1 + px * (x2 - x1)), Math.round(y1 + py * (y2 - y1))];
            const sourceAt = [Math.round(sx + real.width / 2), Math.round(sy + real.height / 2)];
            if (name === 'media')
                await shoot('popup-opening');
            await wait(700);
            const open = {scale: box.scale_x, opacity: box.opacity};
            menu.toggle();
            await wait(60);
            const closing = {scale: box.scale_x, visible: box.visible};
            await wait(500);
            const nearX = Math.abs(pivotAt[0] - sourceAt[0]) < 4 || px === 0 || px === 1;
            lines.push(`${name} popup unfolds from its button: early scale ${early.scale.toFixed(2)} opacity ${early.opacity}, ` +
                `grows from ${pivotAt} (button at ${sourceAt}, side ${box._arrowSide}), open ${open.scale.toFixed(2)}/${open.opacity}, ` +
                `closing ${closing.scale.toFixed(2)} then hidden (${box.visible}): ` +
                `${early.scale < 0.99 && open.scale === 1 && open.opacity === 255 && nearX && closing.visible && closing.scale < 1 && !box.visible && !menu.isOpen}`);
        }
        iface.set_boolean('enable-animations', animations);
        await wait(300);
    }
    out();

    // Clock menu centered on the screen, though the media chip pushes the clock aside
    {
        const menu = Main.panel.statusArea.dateMenu.menu;
        menu.open(0);
        await wait(500);
        const [bx] = menu._boxPointer.get_transformed_position();
        const [bw] = menu._boxPointer.get_transformed_size();
        const [cx] = Main.panel.statusArea.dateMenu.get_transformed_position();
        const [cw] = Main.panel.statusArea.dateMenu.get_transformed_size();
        const monitor = Main.layoutManager.primaryMonitor;
        const middle = Math.round(bx + bw / 2), screenMiddle = Math.round(monitor.x + monitor.width / 2);
        await shoot('clock-menu-centered');
        menu.close(0);
        await wait(300);
        lines.push(`clock menu centered with the media chip: middle ${middle} (screen ${screenMiddle}, clock middle ${Math.round(cx + cw / 2)}): ` +
            `${Math.abs(middle - screenMiddle) <= 1 && Math.abs(cx + cw / 2 - screenMiddle) > 10}`);
    }

    // Menu: cover, title, artist, progress
    await click(ind._chipTitle);
    await wait(1500);
    lines.push(`menu: open (${ind.menu.isOpen}), "${ind._title.text}" by "${ind._artist.text}" on "${ind._album.text}", ${ind._elapsed.text} / ${ind._length.text}, slider ${ind._slider.value.toFixed(2)}: ` +
        `${ind.menu.isOpen && ind._artist.text === 'First Artist' && ind._album.text === 'Test Album' && ind._elapsed.text === '0:42' && ind._length.text === '-2:38' && Math.abs(ind._slider.value - 0.21) < 0.01}`);
    lines.push(`big cover: ${(ind._art.style ?? '').includes('background-image')}`);
    {
        // The card as wide as the chip; the long title scrolls (animations on)
        const [cardWidth] = ind.menu.box.get_transformed_size();
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        const animations = iface.get_boolean('enable-animations');
        iface.set_boolean('enable-animations', true);
        ind._chipTitle.setText(ind._chipTitle.text + ' ', ind._chipTitle._markup + ' '); // (restarts it)
        ind._title.setText(`${ind._title.text} `);
        await wait(3200);
        const chipShift = -Math.round(ind._chipTitle._view.hadjustment.value);
        const titleShift = -Math.round(ind._title._view.hadjustment.value);
        const artistShift = -Math.round(ind._artist._view.hadjustment.value);
        await shoot('media-marquee');
        // A whole turn: it goes until its copy is where it started, before going back
        for (const [name, marquee] of [['chip', ind._chipTitle], ['title', ind._title]]) {
            const adjustment = marquee._view.hadjustment;
            const distance = marquee._first.get_preferred_width(-1)[1] + marquee._gap;
            let peak = 0, back = false, samples = 0;
            const end = Date.now() + (distance / 40 + 3) * 1000;
            while (Date.now() < end && !back) {
                const value = adjustment.value;
                if (value < peak - 5)
                    back = true;
                else
                    peak = Math.max(peak, value);
                samples++;
                await wait(50);
            }
            lines.push(`${name} marquee goes a whole turn, its end gone before its start comes back: peak ${Math.round(peak)} of ${Math.round(distance)} ` +
                `(gap ${marquee._gap}, page ${Math.round(adjustment.page_size)}), back ${back}: ` +
                `${back && peak > distance - 6 && marquee._gap >= adjustment.page_size}`);
        }
        iface.set_boolean('enable-animations', animations);
        await wait(300);
        lines.push(`card as wide as the chip (${Math.round(cardWidth)} / ${ind.width}), long texts scrolling (chip ${chipShift}, title ${titleShift}), short ones still (artist ${artistShift}): ` +
            `${Math.abs(cardWidth - ind.width) < 1 && chipShift < 0 && titleShift < 0 && artistShift === 0}`);
    }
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
        {time: 40000000, text: 'Line three'}, {time: 60000000, text: 'Line four'}, {time: 90000000, text: 'Line five'},
        ...Array.from({length: 15}, (_, i) => ({time: (100 + i * 6) * 1000000, text: `Line ${i + 6}`}))]});
    await click(ind._lyricsButton);
    await wait(1200);
    const current = () => ind._lines.findIndex(l => l.button.has_style_pseudo_class('checked'));
    lines.push(`lyrics on (${settings.get_boolean('panel-media-lyrics')}): ${ind._lines.length} lines, the one at 0:42 highlighted (${current()}): ` +
        `${ind._lyricsView.visible && ind._lines.length === 20 && current() === 2}`);
    await shoot('media-lyrics');
    out();
    await click(ind._lines[3].button);
    await wait(800);
    lines.push(`click on a line: seek there (${player.calls.filter(c => c.startsWith('SetPosition')).at(-1)}), highlighted (${current()}): ` +
        `${player.position === 60000000 && current() === 3}`);
    out();
    // Further down: the line stays in the middle when the menu is opened again, and when the lyrics
    // are turned off and on (they open in height, animated)
    const adjustment = ind._lyricsView.vadjustment;
    const offCenter = () => {
        const line = ind._lines[current()]?.button;
        return line ? `${Math.round(line.y + line.height / 2 - adjustment.value - adjustment.page_size / 2)} (y ${line.y}, page ${adjustment.page_size}, upper ${adjustment.upper})` : NaN;
    };
    ind._seek(ind._lines[14].time); // (off screen for a click)
    await wait(800);
    const down = {current: current(), value: Math.round(adjustment.value), off: offCenter()};
    ind.menu.close(false);
    await wait(300);
    ind.menu.open(false);
    await wait(600);
    const reopened = {value: Math.round(adjustment.value), off: offCenter()};
    lines.push(`lyrics further down: line ${down.current} in the middle (${down.off} px off, scrolled ${down.value}), ` +
        `menu opened again: still there (${reopened.off} px off, scrolled ${reopened.value}): ` +
        `${down.current === 14 && Math.abs(parseInt(down.off)) <= 3 && down.value > 0 && Math.abs(parseInt(reopened.off)) <= 3 && reopened.value === down.value}`);
    {
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        const animations = iface.get_boolean('enable-animations');
        iface.set_boolean('enable-animations', true);
        await wait(300);
        const view = ind._lyricsView;
        settings.set_boolean('panel-media-lyrics', false);
        await wait(60);
        const closing = {height: Math.round(view.height), animated: Boolean(view.get_transition('height'))};
        await wait(500);
        const closed = view.visible;
        settings.set_boolean('panel-media-lyrics', true);
        await wait(90);
        const opening = {height: Math.round(view.height), animated: Boolean(view.get_transition('height'))};
        await wait(800);
        const opened = {height: Math.round(view.height), off: offCenter()};
        lines.push(`lyrics off: closing in height (${closing.height} px, animated ${closing.animated}) then hidden (${closed}), ` +
            `on: opening (${opening.height} px, animated ${opening.animated}) to ${opened.height} px, line in the middle (${opened.off} px off): ` +
            `${closing.animated && closing.height < 260 && !closed && opening.animated && opening.height < 260 && opened.height === 260 && Math.abs(parseInt(opened.off)) <= 3}`);
        iface.set_boolean('enable-animations', animations);
        await wait(300);
    }
    settings.reset('panel-media-lyrics');
    await wait(400);
    await click(ind._play);
    lines.push(`play from the menu: playing again (${player.status}): ${player.status === 'Playing'}`);
    // The progress waves while playing (moving toward the handle), and flattens when paused
    {
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        const animations = iface.get_boolean('enable-animations');
        iface.set_boolean('enable-animations', true);
        await wait(300);
        const slider = ind._slider;
        slider.setPlaying(true); // (the setting changed after it was told)
        await wait(500);
        const phase = slider._phase;
        await wait(200);
        const playing = {amplitude: slider._amplitude, moved: slider._phase !== phase, running: slider._timeline.is_playing()};
        await shoot('media-waves');
        await click(ind._play);
        await wait(600);
        const paused = {status: player.status, amplitude: slider._amplitude, running: slider._timeline.is_playing()};
        lines.push(`progress waves: playing ${JSON.stringify(playing)}, paused ${JSON.stringify(paused)}: ` +
            `${playing.amplitude === 3 && playing.moved && playing.running && paused.status === 'Paused' && paused.amplitude === 0 && !paused.running}`);
        await click(ind._play);
        iface.set_boolean('enable-animations', animations);
        await wait(300);
    }
    // Under Blur my Shell's popup blur (its class on Main.uiGroup), the cover's surface lets it through
    {
        const opaque = ind.menu.box.style;
        Main.uiGroup.add_style_class_name('bms-popup-background-dark');
        await wait(100);
        const blurred = ind.menu.box.style;
        Main.uiGroup.remove_style_class_name('bms-popup-background-dark');
        await wait(100);
        lines.push(`blurred popups: the card's surface translucent ("${blurred}"), opaque again after: ` +
            `${/background-color: rgba\([^)]*,0\.6\)/.test(blurred) && ind.menu.box.style === opaque && /background-color: rgb\(/.test(opaque)}`);
    }
    await click(ind._next);
    await wait(500);
    lines.push(`next: "${ind._title.text}" in the menu and the chip: ${ind._title.text === 'Second song' && ind._chipTitle.text.startsWith('Second song')}`);
    // Next from the chip, menu closed: the menu does not open
    ind.menu.close(false);
    await wait(400);
    await click(ind._chipNext);
    await wait(500);
    lines.push(`next from the chip: "${ind._chipTitle.text}", menu closed (${ind.menu.isOpen}): ${ind._chipTitle.text.startsWith('A rather long song title for the chip') && !ind.menu.isOpen}`);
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
    lines.push(`player exporting its objects late: found (${known}), shown as it started playing ("${ind._chipTitle.text}"): ${known && ind.visible && ind._chipTitle.text.startsWith('Late song')}`);
    late.close();
    await wait(1500);

    // Setting off: gone
    settings.set_boolean('panel-media', false);
    await wait(500);
    lines.push(`setting off: chip and its dot removed: ${!media.indicator && !Main.panel.statusArea.materialMedia && !Main.panel._centerBox.get_children().some(c => c.has_style_class_name?.('material-media-dot-box'))}`);
    settings.reset('panel-media');
    await wait(500);
    player.close();
    await wait(2000);
    lines.push(`setting on, player gone: no chip nor dot (${media.indicator?.visible}, ${media.indicator?._dot?.visible}): ${Boolean(media.indicator) && !media.indicator.visible && !media.indicator._dot.visible}`);
    out();
}

// Weather: a fake Open-Meteo answer (no network); the chip joined to the clock, the card, units, failure
function fakeForecast() {
    const now = Math.floor(GLib.get_real_time() / 1e6);
    const hour = now - now % 3600;
    const day = now - now % 86400;
    const days = [...Array(7).keys()];
    return {
        timezone: 'Europe/Paris', utc_offset_seconds: 3600,
        current: {
            temperature_2m: 21.4, apparent_temperature: 19.6, relative_humidity_2m: 64, is_day: 1, weather_code: 2,
            pressure_msl: 1016.2, wind_speed_10m: 12.3, wind_direction_10m: 0, wind_gusts_10m: 30.8,
            precipitation: 0.2, uv_index: 4.2,
        },
        hourly: {
            time: [...Array(24).keys()].map(i => hour + i * 3600),
            temperature_2m: [...Array(24).keys()].map(i => 15 + i % 8),
            weather_code: [...Array(24).keys()].map(i => [0, 3, 61, 95][i % 4]),
            is_day: [...Array(24).keys()].map(i => (i % 24 < 12 ? 1 : 0)),
            precipitation_probability: [...Array(24).keys()].map(i => i * 4),
        },
        daily: {
            time: days.map(i => day + i * 86400),
            weather_code: days.map(i => [0, 2, 3, 61, 71, 95, 45][i]),
            temperature_2m_max: [22, 25, 18, 20, 12, 16, 21],
            temperature_2m_min: [11, 14, 8, 10, 2, 7, 9],
            sunrise: days.map(i => day + i * 86400 + 7 * 3600),
            sunset: days.map(i => day + i * 86400 + 17 * 3600),
            precipitation_probability_max: [0, 5, 40, 80, 60, 100, 10],
        },
    };
}

// Probe: the islands and the clock pill, frame by frame, while the bar attaches and detaches
async function probePanel(ext) {
    const lines = [];
    new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).set_boolean('enable-animations', true);
    const ind = ext._weather?.indicator;
    if (ind) {
        ind._fetchJson = async () => fakeForecast();
        ext._settings.set_value('panel-weather-location', new GLib.Variant('(sdd)', ['Testville', 48.85, 2.35]));
    }
    await wait(1500);
    const clock = Main.panel.statusArea.dateMenu._clockDisplay;
    const geo = a => {
        const [x, y] = a.get_transformed_position();
        return `${Math.round(x)},${Math.round(y)} ${Math.round(a.width)}x${Math.round(a.height)}`;
    };
    const bar = ext._panel._bar;
    const state = t => lines.push(`${t}: panel ${geo(Main.panel)} center ${geo(Main.panel._centerBox)} clock ${geo(clock)} weather ${ind ? geo(ind) : '-'} attached ${Main.panel.has_style_class_name('material-attached')} bar ${bar.visible ? `${geo(bar)} opacity ${bar.opacity} ${bar.style}` : 'hidden'}`);
    state('islands');
    await shoot('panel-islands');
    const w = global.display.focus_window;
    setMaximized(w, true);
    for (let i = 0; i < 8; i++) {
        await wait(50);
        state(`attach +${(i + 1) * 50}`);
        if (i === 2)
            await shoot('panel-attaching');
    }
    await wait(800);
    state('attached');
    await shoot('panel-attached');
    setMaximized(w, false);
    for (let i = 0; i < 8; i++) {
        await wait(50);
        state(`detach +${(i + 1) * 50}`);
    }
    await wait(800);
    state('detached');
    GLib.file_set_contents(`${OUT}/panel.txt`, lines.join('\n') + '\n');
}

async function testWeather(ext) {
    const settings = ext._settings;
    const lines = [];
    const out = () => GLib.file_set_contents(`${OUT}/weather.txt`, lines.join('\n') + '\n');
    const clock = Main.panel.statusArea.dateMenu;
    const joined = () => clock.has_style_class_name('material-weather-joined');
    const weather = ext._weather;
    let ind = weather?.indicator;
    lines.push(`no place (none in GNOME Weather here): no chip, clock whole (${ind?.visible}, ${joined()}): ${Boolean(ind) && !ind.visible && !joined()}`);
    out();
    if (!ind)
        return;

    // Fake answers from here on (the place is set after: no request ever leaves)
    const urls = [];
    let fail = false;
    const stub = indicator => {
        indicator._fetchJson = async url => {
            urls.push(url);
            await wait(50);
            if (fail)
                throw new Error('test failure');
            return fakeForecast();
        };
    };
    stub(ind);
    settings.set_value('panel-weather-location', new GLib.Variant('(sdd)', ['Testville', 48.85, 2.35]));
    await wait(1500);
    const center = Main.panel._centerBox.get_children();
    const at = center.indexOf(ind.container), clockAt = center.indexOf(clock.container);
    lines.push(`place set: one request (${urls.length}), its coordinates and metric units: ` +
        `${urls.length === 1 && urls[0].includes('latitude=48.8500') && urls[0].includes('longitude=2.3500') && !urls[0].includes('fahrenheit')}`);
    lines.push(`chip "${ind._chipTemp.text}" (${ind._chipIcon.icon_name}) just before the clock (${at}, ${clockAt}): ` +
        `${ind.visible && ind._chipTemp.text === '21°' && ind._chipIcon.icon_name === 'weather-few-clouds-symbolic' && at === clockAt - 1}`);

    // One pill cut in two: same height, 2 px apart, 4 px inner corners, round outer ones
    const [wx, wy] = ind.get_transformed_position();
    const [cx, cy] = clock._clockDisplay.get_transformed_position();
    const wNode = ind.get_theme_node(), cNode = clock._clockDisplay.get_theme_node();
    const gap = Math.round(cx - (wx + ind.width));
    const radii = [wNode.get_border_radius(St.Corner.TOPLEFT), wNode.get_border_radius(St.Corner.TOPRIGHT),
        cNode.get_border_radius(St.Corner.TOPLEFT), cNode.get_border_radius(St.Corner.TOPRIGHT)];
    lines.push(`split pill with the clock: joined (${joined()}), gap ${gap} px, heights ${ind.height}/${clock._clockDisplay.height}, ` +
        `tops ${wy}/${cy}, corners ${radii.join('/')}: ${joined() && gap === 2 && Math.abs(ind.height - clock._clockDisplay.height) <= 1 &&
            Math.abs(wy - cy) <= 1 && radii[0] >= ind.height / 2 - 1 && radii[1] === 8 && radii[2] === 8 && radii[3] >= ind.height / 2 - 1}`);
    lines.push(`same colors as the clock: ${wNode.get_background_color().to_string() === cNode.get_background_color().to_string() &&
        wNode.get_foreground_color().to_string() === cNode.get_foreground_color().to_string()}`);
    await shoot('weather-chip');
    // Same height drawn (GNOME's buttons have a transparent border that would make it shorter):
    // the rows of the chip's color in the screenshot, at the middle of each half
    const {default: GdkPixbuf} = await import('gi://GdkPixbuf');
    const pixbuf = GdkPixbuf.Pixbuf.new_from_file(`${OUT}/weather-chip.png`);
    const bg = wNode.get_background_color();
    const pixels = pixbuf.get_pixels(), stride = pixbuf.get_rowstride(), channels = pixbuf.get_n_channels();
    const drawn = x => {
        const rows = [];
        for (let y = 0; y < 80; y++) {
            const i = y * stride + Math.round(x) * channels;
            if (Math.abs(pixels[i] - bg.red) + Math.abs(pixels[i + 1] - bg.green) + Math.abs(pixels[i + 2] - bg.blue) < 12)
                rows.push(y);
        }
        return rows.length ? [rows[0], rows.at(-1)] : [0, 0];
    };
    const wDrawn = drawn(wx + ind.width - 9), cDrawn = drawn(cx + 9); // by the cut: past the 8 px corners, before the text
    lines.push(`same height drawn as the clock (${wDrawn.join('-')}, ${cDrawn.join('-')}): ${wDrawn[1] > wDrawn[0] && wDrawn[0] === cDrawn[0] && wDrawn[1] === cDrawn[1]}`);
    // Hovered or open, the clock's button draws nothing of its own (no second pill over the chip)
    const states = ['hover', 'checked'].map(state => {
        clock.add_style_pseudo_class(state);
        const node = clock.get_theme_node();
        const nothing = !node.get_box_shadow() && node.get_background_color().alpha === 0;
        // The chip's state in its whole color, not as an inset shadow (drawn inside the transparent
        // border of .clock: a smaller pill)
        const label = clock._clockDisplay;
        const chip = label.get_theme_node();
        const whole = !chip.get_box_shadow() && chip.get_background_color().alpha === 255;
        clock.remove_style_pseudo_class(state);
        const rest = label.get_theme_node().get_background_color();
        const changed = !rest.equal(chip.get_background_color());
        return `${state} ${nothing} ${whole} ${changed}`;
    });
    lines.push(`clock hovered or open: its button draws nothing, its chip changes color and size kept (${states.join(', ')}): ${states.every(x => !x.includes('false'))}`);
    out();

    // The card
    ind.menu.open(0);
    await wait(800);
    const d = ind._details;
    const [mx] = ind.menu.actor.get_transformed_position();
    const middle = Math.round(mx + ind.menu.actor.width / 2), screenMiddle = Math.round(global.screen_width / 2);
    lines.push(`card centered on the screen (middle ${middle}, screen ${screenMiddle}, chip ${Math.round(wx + ind.width / 2)}): ${Math.abs(middle - screenMiddle) <= 1}`);
    lines.push(`card: place "${ind._placeLabel.text}", now ${ind._nowTemp.text}, "${ind._nowDetail.text}": ` +
        `${ind._placeLabel.text === 'Testville' && ind._nowTemp.text === '21°' && ind._nowDetail.text.includes('20°') && ind._nowDetail.text.includes('22°') && ind._nowDetail.text.includes('11°')}`);
    lines.push(`strip: wind "${d.wind.value.text}", humidity "${d.humidity.value.text}", next ${d.sun.icon.icon_name.includes('sunrise') ? 'sunrise' : 'sunset'} ${d.sun.value.text}: ` +
        `${d.wind.value.text === '12 km/h N' && d.humidity.value.text === '64 %' && d.sun.visible && /\d/.test(d.sun.value.text)}`);
    const hours = ind._hourly.get_children();
    const firstHour = hours[0]?.get_children()[0]?.text;
    lines.push(`24 hours, the first one now ("${firstHour}"), chances shown from 30 % ("${hours[7].get_children()[3].text}", "${hours[8].get_children()[3].text}"): ` +
        `${hours.length === 24 && !/\d/.test(firstHour) && hours[7].get_children()[3].text.trim() === '' && hours[8].get_children()[3].text === '32 %'}`);
    const rows = ind._daily.get_children();
    const fills = rows.map(r => r.get_children().find(c => c.has_style_class_name('material-weather-range')).get_first_child());
    const spans = fills.map(f => [f.x, f.x + f.width]);
    lines.push(`5 days (of the 7 answered), ranges within theirs (${spans.map(s => s.join('-')).join(' ')}): ` +
        `${rows.length === 5 && spans.every(([a, b]) => a >= 0 && b <= 64 && b - a >= 6) && spans[4][0] === 0 && spans[1][1] === 64}`);
    const [bw, bh] = ind.menu.box.get_transformed_size();
    lines.push(`card fits the screen (${bw}x${bh}): ${bw > 200 && bh < global.screen_height - 40}`);
    const strip = d.wind.get_parent();
    const content = strip.get_theme_node().get_content_box(strip.get_allocation_box());
    const third = (content.x2 - content.x1) / 3;
    const [sx] = strip.get_transformed_position();
    const centers = Object.values(d).map(detail => Math.round(detail.get_transformed_position()[0] + detail.width / 2 - sx - content.x1));
    lines.push(`strip in three centered thirds (centers ${centers.join(' ')}, third ${Math.round(third)}): ` +
        `${centers.every((c, i) => Math.abs(c - third * (i + 0.5)) <= 2)}`);
    const names = rows.map(r => r.get_first_child());
    lines.push(`day names whole, capitalized (${names.map(n => n.text).join(', ')}): ` +
        `${names.every(n => !n.clutter_text.get_layout().is_ellipsized() && n.text[0] === n.text[0].toLocaleUpperCase())}`);
    await shoot('weather-card');
    // A short screen: the card scrolls within the menu
    ind.menu.actor.style = 'max-height: 300px;';
    await wait(500);
    const view = ind._cardView, vadj = view.vadjustment;
    lines.push(`short screen: the card scrolls (view ${Math.round(view.height)} px, ${Math.round(vadj.page_size)} of ${Math.round(vadj.upper)}): ` +
        `${view.height <= 300 && vadj.upper > vadj.page_size + 100}`);
    await shoot('weather-card-short');
    ind.menu.actor.style = null;
    // The hours scroll sideways with the wheel
    const adjustment = ind._hourlyView.hadjustment;
    const before = adjustment.value;
    if (adjustment.upper > adjustment.page_size) {
        adjustment.value = before + adjustment.step_increment;
        lines.push(`hours scroll sideways (${before} → ${adjustment.value}, of ${adjustment.upper}): ${adjustment.value > before}`);
    } else {
        lines.push(`hours scroll sideways: false (nothing to scroll: ${adjustment.upper}/${adjustment.page_size})`);
    }
    ind.menu.close();
    await wait(500);
    out();

    // Imperial units: asked again, in °F, mph, inHg
    settings.set_string('panel-weather-units', 'imperial');
    await wait(1000);
    lines.push(`imperial: asked in °F / mph / inch (${urls.length} requests), shown in mph ("${d.wind.value.text}"): ` +
        `${urls.at(-1).includes('temperature_unit=fahrenheit') && urls.at(-1).includes('wind_speed_unit=mph') && urls.at(-1).includes('precipitation_unit=inch') &&
            d.wind.value.text.includes('mph')}`);
    settings.reset('panel-weather-units');
    await wait(1000);

    // A failed update keeps the last data, and says so
    fail = true;
    await ind.refresh();
    lines.push(`failed update: chip kept (${ind.visible}), card says so ("${ind._updatedLabel.text}"), retry planned: ` +
        `${ind.visible && ind._failed && ind._updatedLabel.text.includes(GLib.DateTime.new_now_local().format('%H')) && ind._timeoutId > 0}`);
    fail = false;
    await ind.refresh();
    lines.push(`updated again: ${!ind._failed}`);
    out();

    // Another place: the old one's data is not shown meanwhile
    fail = true;
    settings.set_value('panel-weather-location', new GLib.Variant('(sdd)', ['Elsewhere', 10, 20]));
    await wait(800);
    lines.push(`other place, its update failed: no chip with the old place's weather (${ind.visible}): ${!ind.visible && !joined()}`);
    fail = false;

    // No place: no chip, the clock whole again
    settings.reset('panel-weather-location');
    await wait(800);
    lines.push(`no place again: no chip, clock round (${ind.visible}, ${joined()}): ${!ind.visible && !joined()}`);

    // Setting off: gone; on again: back (with a place)
    settings.set_boolean('panel-weather', false);
    await wait(500);
    lines.push(`setting off: chip removed: ${!weather.indicator && !Main.panel.statusArea.materialWeather && !joined()}`);
    settings.reset('panel-weather');
    await wait(500);
    ind = weather.indicator;
    lines.push(`setting on again: chip back in place, hidden without a place: ${Boolean(ind) && !ind.visible &&
        Main.panel._centerBox.get_children().indexOf(ind.container) === Main.panel._centerBox.get_children().indexOf(clock.container) - 1}`);
    lines.push(`no request without a stub (${urls.length} faked): ${urls.every(u => u.startsWith('https://api.open-meteo.com/'))}`);
    out();
}

// Dock with too many apps: the row scrolls between the launcher and the quick settings
async function testDockFit(ext, move) {
    const dock = ext._dock;
    const lines = [];
    const out = () => GLib.file_set_contents(`${OUT}/dockfit.txt`, lines.join('\n') + '\n');
    const saved = global.settings.get_strv('favorite-apps');
    const set = dock.iconSize;
    const edges = () => {
        const visible = dock.icons().filter(i => i.visible);
        const [fx] = visible[0].get_transformed_position();
        const [lx] = visible.at(-1).get_transformed_position();
        const sides = dock.bar.get_children().filter(c => c !== dock._scroll && c.visible);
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
    const scroll = dock._scroll;
    const adjustment = scroll.hadjustment;
    const [rowX, rowY] = scroll.get_transformed_position();
    const row = {left: Math.round(rowX), right: Math.round(rowX + scroll.width)};
    const range = Math.round(adjustment.upper - adjustment.page_size);
    lines.push(`${e.count} apps: icons at the set size (${dock.appIconSize} px, ${dock.appIconPadding} around), the row all the way from the launcher (${e.left} + 8 = ${row.left}) ` +
        `to the quick settings (${row.right} + 8 = ${e.right}), ${range} px more to scroll: ` +
        `${dock.appIconSize === set && dock.appIconPadding === dock.iconPadding && Math.abs(row.left - e.left - 8) <= 1 && Math.abs(e.right - row.right - 8) <= 1 && range > 0}`);
    // The row stays put with the pointer along it, scrolls smoothly with it near an end
    const y = Math.round(rowY + scroll.height / 2);
    move(row.left + Math.round(scroll.width / 2), y);
    await wait(300);
    move(row.left + Math.round(scroll.width * 0.7), y);
    await wait(600);
    const middle = Math.round(adjustment.value);
    move(row.right - 4, y);
    const steps = [];
    for (let i = 0; i < 4; i++) {
        await wait(100);
        steps.push(Math.round(adjustment.value));
    }
    await wait(Math.ceil(range / 1100 * 1000) + 1500);
    const end = Math.round(adjustment.value);
    const lastIcon = dock.icons().filter(i => i.visible).at(-1);
    const [lastX] = lastIcon.get_transformed_position();
    await shoot('dock-many');
    move(row.left + 4, y);
    await wait(Math.ceil(range / 1100 * 1000) + 1500);
    const start = Math.round(adjustment.value);
    const speeds = steps.slice(1).map((v, i) => v - steps[i]);
    lines.push(`scrolls near the ends only: along the middle ${middle}, at the right end speeding up (${steps.join(' ')}) to ${end} (last app shown: ${Math.round(lastX + lastIcon.width)} ≤ ${row.right}), left end ${start} (of ${range}): ` +
        `${middle === 0 && steps[0] > 0 && speeds.every((d, i) => d > 0 && (i === 0 || d >= speeds[i - 1] - 2)) && end === range && lastX + lastIcon.width <= row.right + 1 && start === 0}`);
    move(800, 500);
    await wait(300);
    out();
    global.settings.set_strv('favorite-apps', many.slice(0, 5));
    await wait(1500);
    lines.push(`back to 5 apps: no scrolling (width set ${scroll.natural_width_set}, ${Math.round(adjustment.upper - adjustment.page_size)} px more): ` +
        `${!scroll.natural_width_set && adjustment.upper - adjustment.page_size <= 0 && adjustment.value === 0}`);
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

// Notifications in the dock: the bell before the quick settings (one pill cut in two), GNOME's
// list in its menu (no longer in the clock menu), the count, Super+V, the list given back
async function testNotifications(ext) {
    const lines = [];
    const settings = ext._settings;
    const dock = ext._dock;
    const bell = dock._bell;
    const qs = Main.panel.statusArea.quickSettings;
    const dateMenu = Main.panel.statusArea.dateMenu;
    const list = dateMenu._messageList;
    lines.push(`bell just before the quick settings in the dock: ${!!bell && bell.container.get_next_sibling() === qs.container}`);
    lines.push(`list in the bell's menu, not in the clock menu: ${bell?.menu.box.contains(list) && !dateMenu.menu.box.contains(list)}`);
    const [bx] = bell.get_transformed_position();
    const [qx] = qs.get_transformed_position();
    const clocks = dateMenu._clocksItem;
    clocks?.show();
    lines.push(`clock menu without world clocks, even when GNOME shows them: ${!!clocks && !clocks.visible}`);
    lines.push(`cut: gap ${Math.round(qx - bx - bell.width)} px, heights ${Math.round(bell.height)}/${Math.round(qs.height)}, corners "${bell.get_style()}" | "${qs.get_style()}"`);
    lines.push(`no notification: count hidden: ${!bell._count.visible}`);
    bell.menu.open();
    await wait(900);
    lines.push(`empty list: placeholder ${list._placeholder.visible}, Clear ${list._clearButton.visible}, view empty ${list._messageView.empty} (${list._messageView.messages.length} messages), menu ${bell.menu.box.get_transformed_size().map(Math.round)}`);
    await shoot('notifications-empty');
    bell.menu.close();
    await wait(600);

    const source = new MessageTray.Source({title: 'Test', iconName: 'dialog-information-symbolic'});
    Main.messageTray.add(source);
    for (const n of [1, 2, 3])
        source.addNotification(new MessageTray.Notification({source, title: `Notification ${n}`, body: 'A test notification in the dock'}));
    await wait(1500);
    lines.push(`three notifications: count "${bell._count.text}" shown: ${bell._count.visible && bell._count.text === '3'}`);
    lines.push(`clock dot hidden: ${!dateMenu._indicator.visible}`);
    await shoot('notifications-dock');

    Main.panel.toggleCalendar();
    await wait(900);
    const [, menuY] = bell.menu.box.get_transformed_position();
    const [, menuH] = bell.menu.box.get_transformed_size();
    const [, barY] = dock.bar.get_transformed_position();
    lines.push(`Super+V: bell menu open (${bell.menu.isOpen}), clock menu closed (${!dateMenu.menu.isOpen}), above the dock (bottom ${Math.round(menuY + menuH)} ≤ ${Math.round(barY)}), size ${bell.menu.box.get_transformed_size().map(Math.round)}`);
    await shoot('notifications-menu');
    bell.menu.close();
    await wait(600);
    dateMenu.menu.open();
    await wait(600);
    await shoot('notifications-clock-menu');
    dateMenu.menu.close();
    await wait(400);

    settings.set_boolean('dock-enabled', false);
    await wait(600);
    lines.push(`dock disabled: list back in the clock menu (${dateMenu.menu.box.contains(list)}), first column (${list.get_parent()?.get_first_child() === list}), toggleCalendar GNOME's (${!Object.hasOwn(Main.panel, 'toggleCalendar')})`);
    settings.set_boolean('dock-enabled', true);
    await wait(1000);
    lines.push(`dock enabled again: list in the bell's menu: ${ext._dock?._bell?.menu.box.contains(list)}, count "${ext._dock?._bell?._count.text}"`);
    source.destroy();
    await wait(500);
    lines.push(`notifications gone: count hidden: ${!ext._dock?._bell?._count.visible}`);
    GLib.file_set_contents(`${OUT}/notifications.txt`, lines.join('\n'));
}

// Material look of the quick settings (closed, a submenu open), a dialog like the end session
// one, the clock menu: shots only
async function shootMaterial(move, pointer) {
    const lines = [];
    const qs = Main.panel.statusArea.quickSettings;
    qs.menu.open();
    await wait(1200);
    await shoot('m3-quick-settings');
    const toggle = qs.menu._grid.get_children().find(c => c._menuButton?.visible && c.menu) ?? qs.menu._grid.get_children().find(c => c.menu && c.visible);
    lines.push(`submenu of: ${toggle?.title ?? toggle?.constructor.name}`);
    if (toggle) {
        toggle.menu.open();
        await wait(900);
        await shoot('m3-quick-settings-submenu');
        toggle.menu.close();
        await wait(500);
    }
    const toggles = qs.menu._grid.get_children().filter(c => c.visible);
    lines.push(`${toggles.length} tiles`);
    qs.menu.close();
    await wait(600);

    const dialog = new ModalDialog.ModalDialog();
    dialog.contentLayout.add_child(new Dialog.MessageDialogContent({
        title: 'Log Out Radinux', description: 'Radinux will be logged out automatically in 60 seconds.'}));
    dialog.addButton({label: 'Cancel', action: () => dialog.close(), key: Clutter.KEY_Escape});
    dialog.addButton({label: 'Log Out', action: () => dialog.close(), default: true});
    dialog.open();
    await wait(900);
    await shoot('m3-dialog');
    dialog.close();
    await wait(600);

    const dm = Main.panel.statusArea.dateMenu;
    new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).set_boolean('enable-animations', true);
    await wait(300);
    // The island stretching into the clock menu (popups.js), shot on the way
    const box = dm.menu._boxPointer;
    const morph = () => box._materialMorph?.actor;
    const shape = () => (m => m ? `${Math.round(m.x)},${Math.round(m.y)} ${Math.round(m.width)}x${Math.round(m.height)} opacity ${box.opacity}` : 'none')(morph());
    dm.menu.open();
    for (const [i, ms] of [[1, 120], [2, 300], [3, 550], [4, 850]].map(([n, t], k, all) => [n, t - (k ? all[k - 1][1] : 0)])) {
        await wait(ms);
        lines.push(`opening, frame ${i}: ${shape()}`);
        await shoot(`m3-morph-${i}`);
    }
    await wait(500);
    {
        const island = Main.panel._centerBox;
        const [, iy] = island.get_transformed_position();
        const content = box.bin.get_child();
        const [, cy] = content.get_transformed_position();
        const m = morph();
        lines.push(`open: island grown into the menu (top ${m ? Math.round(m.y) : '-'} = island ${Math.round(iy)}, bottom ${m ? Math.round(m.y + m.height) : '-'} = menu ${Math.round(cy + content.height)}), menu opacity ${box.opacity}: ` +
            `${!!m && Math.abs(m.y - iy) <= 1 && Math.abs(m.y + m.height - cy - content.height) <= 1 && box.opacity === 255}`);
    }
    await shoot('m3-clock-menu');

    // The pointer from the clock to the weather, no click (GNOME: the weather opens, the clock
    // fades): the grown island goes from one menu to the other
    const ext = Main.extensionManager.lookup('material-gnome@radinux.local').stateObj;
    const ind = ext._weather?.indicator;
    if (ind) {
        ind._fetchJson = async () => fakeForecast();
        ext._settings.set_value('panel-weather-location', new GLib.Variant('(sdd)', ['Testville', 48.85, 2.35]));
        await wait(1500);
        const wbox = ind.menu._boxPointer;
        const shapeBefore = morph();
        const [wx, wy] = ind.get_transformed_position();
        move(wx + ind.width / 2, wy + ind.height / 2);
        await wait(150);
        const handed = wbox._materialMorph?.actor;
        lines.push(`hover to the weather: its menu open (${ind.menu.isOpen}), the clock's closing (${!dm.menu.isOpen}), ` +
            `the same grown island handed over (${!!handed && handed === shapeBefore}), clock's no longer: ${ind.menu.isOpen && !dm.menu.isOpen && !!handed && handed === shapeBefore && !box._materialMorph}`);
        await shoot('m3-switch-1');
        await wait(600);
        {
            const content = wbox.bin.get_child();
            const [, cy] = content.get_transformed_position();
            const m = wbox._materialMorph?.actor;
            lines.push(`weather menu: island grown to its bottom (${m ? Math.round(m.y + m.height) : '-'} = ${Math.round(cy + content.height)}), clock's card back (${!box.bin.get_child()._materialHidden}): ` +
                `${!!m && Math.abs(m.y + m.height - cy - content.height) <= 1 && !box.bin.get_child()._materialHidden && wbox.opacity === 255}`);
        }
        await shoot('m3-switch-2');
        const [cx, cy] = dm.get_transformed_position();
        move(cx + dm.width / 2, cy + dm.height / 2);
        await wait(700);
        lines.push(`back to the clock: ${dm.menu.isOpen && !!box._materialMorph && !wbox._materialMorph}`);
        ext._settings.reset('panel-weather-location');
        await wait(300);
    } else {
        lines.push('no weather chip: switch not tried');
    }
    dm.menu.close();
    await wait(800);

    // Full bar: the menu runs down from the bar like honey
    ext._settings.set_string('panel-style', 'full');
    await wait(900);
    dm.menu.open();
    for (const [i, ms] of [[1, 150], [2, 350], [3, 600], [4, 900]].map(([n, t], k, all) => [n, t - (k ? all[k - 1][1] : 0)])) {
        await wait(ms);
        lines.push(`honey, frame ${i}: ${shape()}`);
        await shoot(`m3-honey-${i}`);
    }
    await wait(700);
    {
        const bar = Main.layoutManager.uiGroup.get_children().find(c => c.has_style_class_name?.('material-panel-bar'));
        const [, by] = bar.get_transformed_position();
        const content = box.bin.get_child();
        const [, cy] = content.get_transformed_position();
        const m = box._materialMorph;
        const sh = m?.shape;
        lines.push(`honey open: drawn (${m?.actor instanceof St.DrawingArea}), from the bar's bottom (${sh ? Math.round(sh.top) : '-'} = ${Math.round(by + bar.height)}) to the menu's (${sh ? Math.round(sh.top + sh.height) : '-'} = ${Math.round(cy + content.height)}), stuck by ${sh ? Math.round(sh.f) : '-'} px corners: ` +
            `${m?.actor instanceof St.DrawingArea && Math.abs(sh.top - by - bar.height) <= 1 && Math.abs(sh.top + sh.height - cy - content.height) <= 1 && Math.round(sh.f) === 16 && box.opacity === 255}`);
    }
    await shoot('m3-honey-open');
    dm.menu.close();
    await wait(150);
    lines.push(`honey closing, 150 ms: ${shape()}`);
    await shoot('m3-honey-close');
    await wait(500);
    lines.push(`honey closed: shape gone ${!morph()}, menu visible ${box.visible}`);
    ext._settings.reset('panel-style');
    await wait(600);
    dm.menu.open();
    await wait(1200);
    dm.menu.close();
    await wait(90);
    lines.push(`closing, 90 ms: ${shape()}`);
    await shoot('m3-morph-close');
    await wait(500);
    lines.push(`closed: shape gone ${!morph()}, menu visible ${box.visible}`);

    // A click on the menu while it unrolls: it closes at once
    await wait(500);
    dm.menu.open();
    await wait(300);
    await shoot('m3-click-before');
    {
        const content = box.bin.get_child();
        const [x, y] = content.get_transformed_position();
        move(x + content.width / 2, y + 60);
        await wait(50);
        pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
        pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
        await wait(80);
        lines.push(`click while unrolling: menu closed (${!dm.menu.isOpen}), rolling back up (${!!box._materialMorph?.closing}): ${!dm.menu.isOpen}`);
        await wait(400);
        lines.push(`after the click: hidden (${!box.visible}), shape gone (${!morph()}): ${!box.visible && !morph()}`);
    }
    GLib.file_set_contents(`${OUT}/m3.txt`, lines.join('\n'));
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
        if (GLib.getenv('PREVIEW_SHELL_ONLY') === 'm3') {
            await shootMaterial(move, pointer);
            GLib.file_set_contents(`${OUT}/done`, 'ok');
            return;
        }
        if (GLib.getenv('PREVIEW_SHELL_ONLY') === 'notifications') {
            await testNotifications(Main.extensionManager.lookup('material-gnome@radinux.local').stateObj);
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
        if (GLib.getenv('PREVIEW_SHELL_ONLY') === 'panel') {
            await probePanel(Main.extensionManager.lookup('material-gnome@radinux.local').stateObj);
            GLib.file_set_contents(`${OUT}/done`, 'ok');
            return;
        }
        if (GLib.getenv('PREVIEW_SHELL_ONLY') === 'weather') {
            await testWeather(Main.extensionManager.lookup('material-gnome@radinux.local').stateObj);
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
            await testWeather(fresh);
            await testDockFit(fresh, move);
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
