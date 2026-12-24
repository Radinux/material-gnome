// Window tiling in the island design (setting tiling-enabled), in the spirit of Tiling Assistant:
// - drag a window to a side edge: half, near a corner: quarter, to the top edge: maximized;
// - drag it to the center island of the top bar: a layout picker slides out from under the island
//   (halves, thirds, quarters…); the zone under the pointer is previewed on the screen;
// - after a tile, the free space offers the other windows of the workspace (snap assist);
// - tiled windows keep a gap equal to the islands' margin (lined up with them), resize together,
//   and get their own size back when dragged away;
// - Super+arrows, Windows style, and Super+numpad;
// - auto-tiling (autotile.js), switched with Super+Y or the icon in the top bar.
// Two tilers would fight over the same windows: while Tiling Assistant is enabled, it keeps the job.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {actorTarget} from './warmup.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {AutoTiler} from './autotile.js';

const TILING_ASSISTANT = 'tiling-assistant@leleat-on-github';
const EDGE = 16;         // pointer this close to a screen edge: tile
const INNER_EDGE = 2;    // … to an edge shared with another monitor (just crossing it must not tile)
const CORNER = 140;      // … this close to a corner, along a side edge: quarter
const ISLAND_GAP = 6;    // between the center island and the layout picker (the bar's top margin)
const ANIMATION_TIME = 200;
const FOLLOW_SLACK = 32; // a window dragged out of its tile: Mutter's own anchor is kept this close to ours
const CARD_WIDTH = 96;   // a layout of the picker (its height follows the screen)
const CARD_GAP = 6;      // around and between the zones of a layout
const ZONE_RADIUS = 8;   // px: a zone's corners at the layout's corners (concentric with it)…
const ZONE_INNER = 3;    // … and where it meets another zone (nearly square, a connected group)
const THUMB_MIN = 150;   // snap assist thumbnails
const THUMB_MAX = 240;
const FULL = [0, 0, 1, 1];

// Layouts of the picker: zones [x, y, width, height] in fractions of the work area
const LAYOUTS = [
    [[0, 0, 1 / 2, 1], [1 / 2, 0, 1 / 2, 1]],
    [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]],
    [[0, 0, 2 / 3, 1], [2 / 3, 0, 1 / 3, 1]],
    [[0, 0, 1 / 2, 1 / 2], [1 / 2, 0, 1 / 2, 1 / 2], [0, 1 / 2, 1 / 2, 1 / 2], [1 / 2, 1 / 2, 1 / 2, 1 / 2]],
    [[0, 0, 1, 1 / 2], [0, 1 / 2, 1, 1 / 2]],
    [FULL],
];

// Shortcuts with a fixed zone (numpad)
const FIXED_KEYS = {
    'tiling-top-half': [0, 0, 1, 1 / 2],
    'tiling-bottom-half': [0, 1 / 2, 1, 1 / 2],
    'tiling-top-left': [0, 0, 1 / 2, 1 / 2],
    'tiling-top-right': [1 / 2, 0, 1 / 2, 1 / 2],
    'tiling-bottom-left': [0, 1 / 2, 1 / 2, 1 / 2],
    'tiling-bottom-right': [1 / 2, 1 / 2, 1 / 2, 1 / 2],
};
// Shortcuts that depend on the window's state (Windows style)
const DYNAMIC_KEYS = ['tiling-left', 'tiling-right', 'tiling-up', 'tiling-down', 'tiling-maximize', 'tiling-toggle-mode'];
const INDICATOR_ROLE = 'materialTiling';
const ICONS = GLib.build_filenamev([GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]), 'icons']);

// GNOME settings taken over while tiling is on: Mutter's own edge tiling (it would show its own
// preview and tile too) and the shortcuts ours replace (only the accelerators we use are removed)
const OVERRIDES = [
    ['org.gnome.mutter', 'edge-tiling'],
    ['org.gnome.mutter.keybindings', 'toggle-tiled-left'],
    ['org.gnome.mutter.keybindings', 'toggle-tiled-right'],
    ['org.gnome.desktop.wm.keybindings', 'maximize'],
    ['org.gnome.desktop.wm.keybindings', 'unmaximize'],
];

const RESIZE_OPS = new Set(Object.entries(Meta.GrabOp)
    .filter(([name]) => name.includes('RESIZING')).map(([, value]) => value));
const UNCONSTRAINED = 1024; // META_GRAB_OP_WINDOW_FLAG_UNCONSTRAINED

const near = (a, b, tolerance = 0.01) => Math.abs(a - b) < tolerance;
const sameZone = (a, b) => a === b || Boolean(a && b && a.every((v, i) => near(v, b[i])));
const isFull = zone => sameZone(zone, FULL);
const rectOf = r => ({x: r.x, y: r.y, width: r.width, height: r.height});
const sameRect = (a, b) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const now = () => GLib.get_monotonic_time();

// Pixel rectangle of a zone: `gap` around the work area and between windows
function zoneRect([fx, fy, fw, fh], area, gap) {
    const px = f => area.x + gap + f * (area.width - gap);
    const py = f => area.y + gap + f * (area.height - gap);
    const x = Math.round(px(fx));
    const y = Math.round(py(fy));
    return {x, y, width: Math.round(px(fx + fw)) - gap - x, height: Math.round(py(fy + fh)) - gap - y};
}

// The other way: zone of a rectangle (after a resize)
function rectZone(rect, area, gap) {
    const fx = (rect.x - area.x - gap) / (area.width - gap);
    const fy = (rect.y - area.y - gap) / (area.height - gap);
    return [fx, fy, (rect.x + rect.width - area.x) / (area.width - gap) - fx,
        (rect.y + rect.height - area.y) / (area.height - gap) - fy];
}

// Largest free zone of the screen, on a grid of sixths × halves (halves, thirds and quarters fall
// on it); none when nothing is tiled or nothing is free. Ties go to the tallest.
function freeZone(zones) {
    const COLS = 6, ROWS = 2;
    const covered = (c, r) => zones.some(([x, y, w, h]) => {
        const cx = (c + 0.5) / COLS, cy = (r + 0.5) / ROWS;
        return cx > x && cx < x + w && cy > y && cy < y + h;
    });
    let best = null;
    for (let c0 = 0; c0 < COLS; c0++) {
        for (let c1 = c0 + 1; c1 <= COLS; c1++) {
            for (let r0 = 0; r0 < ROWS; r0++) {
                for (let r1 = r0 + 1; r1 <= ROWS; r1++) {
                    let free = true;
                    for (let c = c0; c < c1 && free; c++) {
                        for (let r = r0; r < r1 && free; r++)
                            free = !covered(c, r);
                    }
                    const area = (c1 - c0) * (r1 - r0);
                    if (free && (!best || area > best.area || (area === best.area && r1 - r0 > best.rows)))
                        best = {area, rows: r1 - r0, zone: [c0 / COLS, r0 / ROWS, (c1 - c0) / COLS, (r1 - r0) / ROWS]};
                }
            }
        }
    }
    return best && best.area < COLS * ROWS ? best.zone : null;
}

// Normal resizable windows (Mutter says a maximized or fullscreen window cannot be moved or resized)
function tileable(win) {
    if (!win || win.get_window_type() !== Meta.WindowType.NORMAL || win.is_skip_taskbar())
        return false;
    return Boolean(win.get_maximize_flags()) || win.is_fullscreen() || (win.allows_move() && win.allows_resize());
}

// Thumbnail cropped to the window frame (same method as the dock previews: a clone of the
// window's surfaces, not of the window actor, which other extensions decorate)
function thumbnail(win, width, height) {
    const bin = new St.Widget({
        style_class: 'material-snap-assist-thumb',
        layout_manager: new Clutter.BinLayout(),
        width,
        height,
    });
    const actor = win.get_compositor_private();
    const frame = win.get_frame_rect();
    const buffer = win.get_buffer_rect();
    if (!actor || frame.width <= 0 || frame.height <= 0)
        return bin;
    const scale = Math.min(width / frame.width, height / frame.height, 1);
    const holder = new St.Widget({
        width: Math.round(frame.width * scale),
        height: Math.round(frame.height * scale),
        clip_to_allocation: true,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
    });
    const surfaces = actor.get_children().find(c =>
        GObject.type_name(c.constructor.$gtype).startsWith('MetaSurface'));
    holder.add_child(new Clutter.Clone({
        source: surfaces ?? actor,
        x: Math.round((buffer.x - frame.x) * scale),
        y: Math.round((buffer.y - frame.y) * scale),
        width: Math.round(buffer.width * scale),
        height: Math.round(buffer.height * scale),
    }));
    bin.add_child(holder);
    return bin;
}

// Where the dragged window will land: a primary-tinted island under the window
class TilePreview {
    constructor() {
        this.actor = new St.Widget({style_class: 'material-tile-preview', visible: false});
        global.window_group.add_child(this.actor);
        this.rect = null;
    }

    show(win, rect) {
        const windowActor = win.get_compositor_private();
        if (windowActor?.get_parent() === global.window_group)
            global.window_group.set_child_below_sibling(this.actor, windowActor);
        if (this.rect && sameRect(this.rect, rect))
            return;
        if (!this.rect) {
            // Grows out of the window
            const frame = win.get_frame_rect();
            this.actor.remove_all_transitions();
            this.actor.set({x: frame.x, y: frame.y, width: frame.width, height: frame.height, opacity: 0});
            this.actor.show();
        }
        this.rect = rect;
        this.actor.ease({
            ...rect,
            opacity: 255,
            duration: ANIMATION_TIME,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    hide() {
        if (!this.rect)
            return;
        this.rect = null;
        this.actor.ease({
            opacity: 0,
            duration: ANIMATION_TIME,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onStopped: () => {
                if (!this.rect)
                    this.actor.hide();
            },
        });
    }

    destroy() {
        this.actor.destroy();
    }
}

// Layout picker: an island that slides out from under the center island of the top bar while a
// window is dragged, announced by a small tab under the island. Both sit below the bar, so they
// come out from behind it.
class LayoutPicker {
    constructor() {
        this.actor = new St.BoxLayout({style_class: 'material-layout-picker', visible: false});
        this._tab = new St.Widget({
            style_class: 'material-layout-tab',
            layout_manager: new Clutter.BinLayout(),
            visible: false,
        });
        this._tab.add_child(new St.Widget({
            style_class: 'material-layout-tab-grip',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
            y_expand: true,
        }));
        this._zones = [];
        for (const layout of LAYOUTS) {
            const card = new St.Widget({style_class: 'material-layout', layout_manager: new Clutter.FixedLayout()});
            this.actor.add_child(card);
            for (const zone of layout) {
                const [x, y, w, h] = zone;
                const left = x < 0.01, top = y < 0.01, right = x + w > 0.99, bottom = y + h > 0.99;
                const corner = on => `${on ? ZONE_RADIUS : ZONE_INNER}px`;
                const widget = new St.Widget({
                    style_class: 'material-layout-zone',
                    style: `border-radius: ${corner(top && left)} ${corner(top && right)} ${corner(bottom && right)} ${corner(bottom && left)};`,
                });
                card.add_child(widget);
                this._zones.push({widget, zone, card});
            }
        }
        for (const actor of [this.actor, this._tab]) {
            Main.layoutManager.addChrome(actor);
            Main.layoutManager.uiGroup.set_child_below_sibling(actor, Main.layoutManager.panelBox);
        }
        this.actor.connect('notify::translation-y', () => this._clip());
        this.active = false;
        this.shown = false;
        this._hovered = null;
    }

    // Size of the layouts (the screen's shape) and place under the island
    _place() {
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        const height = Math.round(CARD_WIDTH * area.height / area.width);
        for (const {widget, zone, card} of this._zones) {
            card.set_size(CARD_WIDTH, height);
            const r = zoneRect(zone, {x: 0, y: 0, width: CARD_WIDTH, height}, CARD_GAP);
            widget.set({x: r.x, y: r.y, width: r.width, height: r.height});
        }
        // Measured hidden: their style (spacing, padding) is only read when shown otherwise
        this.actor.ensure_style();
        this._tab.ensure_style();
        const [, width] = this.actor.get_preferred_width(-1);
        const [, pickerHeight] = this.actor.get_preferred_height(width);
        this.actor.set_size(width, pickerHeight);
        const [, tabWidth] = this._tab.get_preferred_width(-1);
        const [, tabHeight] = this._tab.get_preferred_height(tabWidth);
        this._tab.set_size(tabWidth, tabHeight);
        this._position();
    }

    // Under the island, where it is now: it moves during a drag (a maximized window that is
    // dragged leaves the maximized state, and the bar attached to the edge becomes islands again)
    _position() {
        const island = Main.panel._centerBox;
        const [ix, iy] = island.get_transformed_position();
        const [iw, ih] = island.get_transformed_size();
        this._top = Math.round(iy + ih);
        const center = ix + iw / 2;
        this.actor.set_position(Math.round(center - this.actor.width / 2), this._top + ISLAND_GAP);
        this._tab.set_position(Math.round(center - this._tab.width / 2), this._top + ISLAND_GAP);
        this._clip();
    }

    // Drawn once ahead (warmup.js), out as when a drag brings it
    warmTarget() {
        return actorTarget(() => {
            if (this.active || this.actor.visible || !Main.panel._centerBox.mapped)
                return null;
            this._place();
            this.actor.remove_all_transitions();
            this.actor.translation_y = 0;
            this._clip();
            return [this.actor, this._tab];
        }, () => {
            if (this.active)
                return;
            this.actor.hide();
            this._tab.hide();
            this.actor.translation_y = this._hiddenY();
            this._clip();
        });
    }

    _hiddenY() {
        return -(this.actor.height + ISLAND_GAP);
    }

    // Only what is below the island shows (the bar may be translucent), shadow included once
    // the picker is out
    _clip() {
        const top = Math.max(0, -ISLAND_GAP - this.actor.translation_y);
        if (top >= this.actor.height)
            this.actor.set_clip(0, 0, 0, 0);
        else
            this.actor.set_clip(-24, top, this.actor.width + 48, this.actor.height - top + 24);
    }

    // A window drag starts: the tab comes out
    begin() {
        if (!Main.layoutManager.panelBox.visible || !Main.panel._centerBox.visible)
            return;
        this._place();
        this.active = true;
        this.shown = false;
        this.actor.remove_all_transitions();
        this.actor.translation_y = this._hiddenY();
        this._clip();
        this.actor.show();
        this._showTab(true);
    }

    _showTab(on) {
        this._tab.remove_all_transitions();
        if (on && !this._tab.visible) {
            this._tab.set({opacity: 0, translation_y: -this._tab.height - ISLAND_GAP});
            this._tab.show();
        }
        this._tab.ease({
            opacity: on ? 255 : 0,
            translation_y: on ? 0 : -this._tab.height - ISLAND_GAP,
            duration: ANIMATION_TIME,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onStopped: () => {
                if (!on || !this.active)
                    this._tab.hide();
            },
        });
    }

    _setShown(on) {
        this.shown = on;
        this.actor.remove_all_transitions();
        this.actor.ease({
            translation_y: on ? 0 : this._hiddenY(),
            duration: ANIMATION_TIME,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
        this._showTab(!on && this.active);
    }

    // Pointer at (x, y) during the drag: opens with the pointer on the tab, stays open while it is
    // on the picker, both exactly as they are drawn (above it, on the island it comes out of, too).
    // Returns the zone under the pointer.
    track(x, y) {
        if (!this.active)
            return null;
        this._position();
        const {x: left, y: top, width, height} = this.actor;
        const inside = this.shown
            ? x >= left && x < left + width && y < top + height
            : x >= this._tab.x && x < this._tab.x + this._tab.width &&
              y >= this._top + ISLAND_GAP && y < this._top + ISLAND_GAP + this._tab.height;
        if (inside !== this.shown)
            this._setShown(inside);
        const hit = inside ? this._hit(x, y) : null;
        if (hit !== this._hovered) {
            this._hovered?.widget.remove_style_pseudo_class('checked');
            hit?.widget.add_style_pseudo_class('checked');
            this._hovered = hit ?? null;
        }
        return hit?.zone ?? null;
    }

    // The layout under the pointer (its gaps and the picker's padding included), and in it the
    // nearest zone: no dead spot between zones
    _hit(x, y) {
        const [, pickerY] = this.actor.get_transformed_position();
        const card = this.actor.get_children().find(c => {
            const [cx] = c.get_transformed_position();
            const half = 5;
            return x >= cx - half && x < cx + c.width + half && y >= pickerY && y < pickerY + this.actor.height;
        });
        if (!card)
            return null;
        let best = null, bestDistance = Infinity;
        for (const zone of this._zones.filter(z => z.card === card)) {
            const [zx, zy] = zone.widget.get_transformed_position();
            const dx = Math.max(zx - x, 0, x - (zx + zone.widget.width));
            const dy = Math.max(zy - y, 0, y - (zy + zone.widget.height));
            const distance = dx * dx + dy * dy;
            if (distance < bestDistance) {
                best = zone;
                bestDistance = distance;
            }
        }
        return best;
    }

    end() {
        if (!this.active)
            return;
        this.active = false;
        this._hovered?.widget.remove_style_pseudo_class('checked');
        this._hovered = null;
        if (this.shown) {
            this.shown = false;
            this.actor.ease({
                translation_y: this._hiddenY(),
                duration: ANIMATION_TIME,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onStopped: () => {
                    if (!this.active)
                        this.actor.hide();
                },
            });
        } else {
            this.actor.hide();
        }
        this._showTab(false);
    }

    destroy() {
        this.actor.destroy();
        this._tab.destroy();
    }
}

// Snap assist: in the free space, the other windows of the workspace; the one picked fills it
class SnapAssist {
    constructor(rect, monitorIndex, windows, onPick, onClose) {
        const monitor = Main.layoutManager.monitors[monitorIndex];
        // Full monitor: a click outside the windows closes it
        this.actor = new St.Widget({
            reactive: true,
            x: monitor.x,
            y: monitor.y,
            width: monitor.width,
            height: monitor.height,
            opacity: 0,
        });
        const zone = new St.Widget({
            style_class: 'material-snap-assist',
            layout_manager: new Clutter.BinLayout(),
            x: rect.x - monitor.x,
            y: rect.y - monitor.y,
            width: rect.width,
            height: rect.height,
            reactive: true,
        });
        this.actor.add_child(zone);
        this._zone = zone;

        // As many columns as fit; the rows that do not fit are left out
        const padding = 16, spacing = 8, itemPadding = 16, header = 36;
        const available = rect.width - 2 * padding;
        const columns = Math.max(1, Math.min(windows.length,
            Math.floor((available + spacing) / (THUMB_MIN + itemPadding + spacing))));
        const thumbWidth = Math.max(80, Math.min(THUMB_MAX,
            Math.floor((available + spacing) / columns - spacing - itemPadding)));
        const thumbHeight = Math.round(thumbWidth * 0.625);
        const rows = Math.max(1, Math.floor((rect.height - 2 * padding + spacing) /
            (thumbHeight + header + itemPadding / 2 + spacing)));
        windows = windows.slice(0, columns * rows);

        const grid = new St.BoxLayout({
            style_class: 'material-snap-assist-grid',
            orientation: Clutter.Orientation.VERTICAL,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        zone.add_child(grid);
        this.items = [];
        let row = null;
        windows.forEach((win, i) => {
            if (i % columns === 0) {
                row = new St.BoxLayout({style_class: 'material-snap-assist-row'});
                grid.add_child(row);
            }
            const box = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL});
            const title = new St.BoxLayout({style_class: 'material-snap-assist-header', width: thumbWidth});
            const app = Shell.WindowTracker.get_default().get_window_app(win);
            if (app)
                title.add_child(app.create_icon_texture(20));
            const label = new St.Label({
                style_class: 'material-snap-assist-title',
                text: win.get_title() ?? app?.get_name() ?? '',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            title.add_child(label);
            box.add_child(title);
            box.add_child(thumbnail(win, thumbWidth, thumbHeight));
            const item = new St.Button({style_class: 'material-snap-assist-item', can_focus: true, child: box});
            item.connect('clicked', () => onPick(win));
            item._window = win;
            row.add_child(item);
            this.items.push(item);
        });

        // A click anywhere but on a window closes it
        this.actor.connect('button-press-event', (actor, event) => {
            const target = global.stage.get_event_actor(event);
            if (this.items.some(item => item.contains(target)))
                return Clutter.EVENT_PROPAGATE;
            onClose();
            return Clutter.EVENT_STOP;
        });
        this.actor.connect('key-press-event', (actor, event) => {
            const directions = {
                [Clutter.KEY_Left]: St.DirectionType.LEFT,
                [Clutter.KEY_Right]: St.DirectionType.RIGHT,
                [Clutter.KEY_Up]: St.DirectionType.UP,
                [Clutter.KEY_Down]: St.DirectionType.DOWN,
                [Clutter.KEY_Tab]: St.DirectionType.TAB_FORWARD,
                [Clutter.KEY_ISO_Left_Tab]: St.DirectionType.TAB_BACKWARD,
            };
            const symbol = event.get_key_symbol();
            if (symbol === Clutter.KEY_Escape) {
                onClose();
                return Clutter.EVENT_STOP;
            }
            if (symbol in directions) {
                this.actor.navigate_focus(global.stage.get_key_focus(), directions[symbol], false);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        Main.layoutManager.addTopChrome(this.actor);
        this._grab = Main.pushModal(this.actor, {actionMode: Shell.ActionMode.POPUP});
        this.items[0]?.grab_key_focus();

        zone.set_pivot_point(0.5, 0.5);
        zone.set_scale(0.96, 0.96);
        zone.ease({scale_x: 1, scale_y: 1, duration: ANIMATION_TIME, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        this.actor.ease({opacity: 255, duration: ANIMATION_TIME, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    destroy() {
        if (this._grab)
            Main.popModal(this._grab);
        this._grab = null;
        const actor = this.actor;
        actor.reactive = false;
        actor.ease({
            opacity: 0,
            duration: ANIMATION_TIME / 2,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onStopped: () => actor.destroy(),
        });
    }
}

// Icon in the top bar (right island): floating or auto-tiling, switched from its menu
const TilingIndicator = GObject.registerClass(
class MaterialTilingIndicator extends PanelMenu.Button {
    _init(settings) {
        super._init(0.5, _('Tiling'));
        this.add_style_class_name('material-tiling-indicator');
        this._settings = settings;
        const icon = name => Gio.FileIcon.new(Gio.File.new_for_path(
            GLib.build_filenamev([ICONS, `material-tiling-${name}-symbolic.svg`])));
        this._gicons = {floating: icon('floating'), auto: icon('auto')};
        this._icon = new St.Icon({style_class: 'system-status-icon'});
        this.add_child(this._icon);
        this._switch = new PopupMenu.PopupSwitchMenuItem(_('Auto-tiling'), false);
        this._switch.connect('toggled', (item, on) => settings.set_string('tiling-mode', on ? 'auto' : 'floating'));
        this.menu.addMenuItem(this._switch);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction(_('Tiling settings'), () => Extension.lookupByURL(import.meta.url)?.openPreferences());
        settings.connectObject('changed::tiling-mode', () => this._sync(), this);
        this._sync();
    }

    _sync() {
        const auto = this._settings.get_string('tiling-mode') === 'auto';
        this._icon.gicon = this._gicons[auto ? 'auto' : 'floating'];
        this._switch.setToggleState(auto);
    }

    get auto() {
        return this._settings.get_string('tiling-mode') === 'auto';
    }
});

export class MaterialTiling {
    constructor(settings) {
        this._settings = settings;
        this._on = false;
        settings.connectObject('changed::tiling-enabled', () => this._sync(), this);
        Main.extensionManager.connectObject('extension-state-changed', (manager, extension) => {
            if (extension.uuid === TILING_ASSISTANT)
                this._sync();
        }, this);
        this._sync();
    }

    get active() {
        return this._on;
    }

    // Drawn once ahead (warmup.js)
    warmTargets() {
        return this._on && this._picker ? [this._picker.warmTarget()] : [];
    }

    _sync() {
        const assistant = Main.extensionManager.lookup(TILING_ASSISTANT);
        const want = this._settings.get_boolean('tiling-enabled') && assistant?.state !== ExtensionState.ACTIVE;
        if (want && !this._on)
            this._start();
        else if (!want && this._on)
            this._stop();
    }

    _start() {
        this._on = true;
        this._owner = {};
        this._drag = null;
        this._resize = null;
        this._assist = null;
        this._assistId = 0;
        this._retileId = 0;
        this._preview = new TilePreview();
        this._picker = new LayoutPicker();
        this._override(true);

        global.display.connectObject(
            'grab-op-begin', (display, win, op) => this._grabBegin(win, op),
            'grab-op-end', (display, win) => this._grabEnd(win),
            'workareas-changed', () => this._queueRetile(),
            this._owner);
        global.workspace_manager.connectObject('active-workspace-changed', () => this._closeAssist(), this._owner);
        Main.overview.connectObject('showing', () => this._closeAssist(), this._owner);
        this._settings.connectObject(
            'changed::tiling-gap', () => this._queueRetile(),
            'changed::tiling-mode', () => this._syncAuto(),
            'changed::tiling-indicator', () => this._syncIndicator(),
            this._owner);
        this._auto = null;
        this._indicator = null;
        this._syncAuto();
        this._syncIndicator();

        // In auto-tiling, the windows of the trees have their place: the numpad zones do not apply,
        // the arrows swap them with their neighbor
        for (const [key, zone] of Object.entries(FIXED_KEYS)) {
            this._bind(key, () => {
                const win = this._focused();
                if (win && !this._auto?.has(win))
                    this.tile(win, zone, win.get_monitor(), {assist: true});
            });
        }
        this._bind('tiling-left', () => this._autoKey(-1, 0) || this._horizontal(-1));
        this._bind('tiling-right', () => this._autoKey(1, 0) || this._horizontal(1));
        this._bind('tiling-up', () => this._autoKey(0, -1) || this._up());
        this._bind('tiling-down', () => this._autoKey(0, 1) || this._down());
        this._bind('tiling-maximize', () => {
            const win = this._focused();
            if (win && this._auto?.has(win))
                win.is_maximized() ? win.unmaximize() : win.maximize();
            else if (win)
                win.is_maximized() ? this.untile(win) : this.tile(win, FULL);
        });
        this._bind('tiling-toggle-mode', () => {
            this._settings.set_string('tiling-mode',
                this._settings.get_string('tiling-mode') === 'auto' ? 'floating' : 'auto');
        });
    }

    _syncAuto() {
        const auto = this._settings.get_string('tiling-mode') === 'auto';
        if (auto && !this._auto) {
            this._closeAssist();
            this._auto = new AutoTiler(this);
        } else if (!auto && this._auto) {
            this._auto.destroy();
            this._auto = null;
        }
    }

    _syncIndicator() {
        const show = this._settings.get_boolean('tiling-indicator');
        if (show && !this._indicator) {
            this._indicator = new TilingIndicator(this._settings);
            Main.panel.addToStatusArea(INDICATOR_ROLE, this._indicator, 1, 'right');
        } else if (!show && this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }

    get auto() {
        return this._auto;
    }

    // A window is being dragged or resized by the user
    get grabbing() {
        return Boolean(this._drag || this._resize);
    }

    get indicator() {
        return this._indicator;
    }

    // Auto-tiling: Super+arrows swap with the neighbor; with none above, maximize; below, back
    // from maximized. True when handled.
    _autoKey(dx, dy) {
        const win = this._focused();
        if (!win || !this._auto?.has(win))
            return false;
        if (win.is_maximized()) {
            if (dy > 0)
                win.unmaximize();
            return true;
        }
        if (!this._auto.swap(win, dx, dy) && dy < 0)
            win.maximize();
        return true;
    }

    // Rectangle of a zone in an area, with the gap
    zoneRect(zone, area) {
        return zoneRect(zone, area, this._gap());
    }

    _stop() {
        this._on = false;
        if (this._drag)
            this._dragEnd(true);
        this._resize = null;
        this._closeAssist();
        this._auto?.destroy();
        this._auto = null;
        this._indicator?.destroy();
        this._indicator = null;
        for (const key of [...Object.keys(FIXED_KEYS), ...DYNAMIC_KEYS])
            Main.wm.removeKeybinding(key);
        global.display.disconnectObject(this._owner);
        global.workspace_manager.disconnectObject(this._owner);
        Main.overview.disconnectObject(this._owner);
        this._settings.disconnectObject(this._owner);
        if (this._retileId)
            GLib.source_remove(this._retileId);
        this._retileId = 0;
        this._preview.destroy();
        this._picker.destroy();
        this._override(false);
    }

    destroy() {
        if (this._on)
            this._stop();
        this._settings.disconnectObject(this);
        Main.extensionManager.disconnectObject(this);
    }

    // Also while the snap assist is open (it is modal): the shortcut closes it and goes on
    _bind(key, handler) {
        Main.wm.addKeybinding(key, this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.POPUP, () => {
                if (Main.actionMode === Shell.ActionMode.POPUP && !this._assist)
                    return;
                this._closeAssist();
                handler();
            });
    }

    // GNOME's settings: their own values are kept in tiling-overridden and given back when tiling
    // stops. Kept as they were if the shell stopped without giving them back (crash).
    _override(on) {
        const ours = [...Object.keys(FIXED_KEYS), ...DYNAMIC_KEYS].flatMap(key => this._settings.get_strv(key));
        let saved = {};
        try {
            saved = JSON.parse(this._settings.get_string('tiling-overridden') || '{}');
        } catch {}
        const source = Gio.SettingsSchemaSource.get_default();
        for (const [schema, key] of OVERRIDES) {
            if (!source.lookup(schema, true)?.has_key(key))
                continue;
            const settings = new Gio.Settings({schema_id: schema});
            const id = `${schema} ${key}`;
            if (on) {
                if (!(id in saved))
                    saved[id] = settings.get_user_value(key)?.print(true) ?? null;
                if (key === 'edge-tiling')
                    settings.set_boolean(key, false);
                else
                    settings.set_strv(key, settings.get_strv(key).filter(a => !ours.includes(a)));
            } else if (id in saved) {
                if (saved[id] === null)
                    settings.reset(key);
                else
                    settings.set_value(key, GLib.Variant.parse(null, saved[id], null, null));
                delete saved[id];
            }
        }
        this._settings.set_string('tiling-overridden', on ? JSON.stringify(saved) : '');
    }

    _gap() {
        return this._settings.get_int('tiling-gap');
    }

    _focused() {
        const win = global.display.focus_window;
        return tileable(win) ? win : null;
    }

    // Tile state of a window, kept on the window itself (it survives the extension being
    // disabled while the screen is locked). Dropped when the window left its tile.
    state(win) {
        const state = win?._materialTile;
        if (!state)
            return null;
        if (isFull(state.zone) && !state.fill) {
            if (win.is_maximized())
                return state;
        } else if (!win.get_maximize_flags() && (now() - state.time < 1000000 || (
            Math.abs(win.get_frame_rect().x - state.rect.x) <= 8 &&
            Math.abs(win.get_frame_rect().y - state.rect.y) <= 8))) {
            return state;
        }
        delete win._materialTile;
        return null;
    }

    _tiled(workspace, monitor) {
        return global.display.list_all_windows().filter(w =>
            w.get_workspace() === workspace && !w.minimized && w.get_monitor() === monitor &&
            this.state(w) && !isFull(w._materialTile.zone));
    }

    // ----- Tiling -----
    // fill: the whole work area with the gap rather than maximized (a lone window in auto-tiling)
    tile(win, zone, monitor = win.get_monitor(), {assist = false, fill = false} = {}) {
        if (!tileable(win))
            return;
        const frame = rectOf(win.get_frame_rect());
        const maximized = Boolean(win.get_maximize_flags());
        const untiled = win._materialTile?.untiled ?? (maximized ? null : frame);
        if (win.is_fullscreen())
            win.unmake_fullscreen();
        if (win.minimized)
            win.unminimize();
        if (monitor !== win.get_monitor())
            win.move_to_monitor(monitor);
        const state = {zone, monitor, untiled, fill, time: now()};
        win._materialTile = state;
        if (isFull(zone) && !fill) {
            if (!win.is_maximized())
                win.maximize();
            return;
        }
        const rect = zoneRect(zone, win.get_work_area_for_monitor(monitor), this._gap());
        state.rect = rect;
        if (!maximized)
            this._animate(win, frame);
        this._moveResize(win, rect);
        if (assist && this._settings.get_boolean('tiling-snap-assist'))
            this._queueAssist(win, monitor);
    }

    // Own size back, on the window's current monitor
    untile(win) {
        const state = win._materialTile;
        delete win._materialTile;
        const maximized = Boolean(win.get_maximize_flags());
        if (!state?.untiled) {
            if (maximized)
                win.unmaximize();
            return;
        }
        const r = state.untiled;
        const area = win.get_work_area_for_monitor(win.get_monitor());
        const inside = r.x + r.width / 2 >= area.x && r.x + r.width / 2 < area.x + area.width &&
            r.y + r.height / 2 >= area.y && r.y + r.height / 2 < area.y + area.height;
        const x = inside ? r.x : Math.round(area.x + (area.width - r.width) / 2);
        const y = inside ? r.y : Math.round(area.y + (area.height - r.height) / 2);
        if (!maximized)
            this._animate(win, rectOf(win.get_frame_rect()));
        this._moveResize(win, {x, y, width: r.width, height: r.height});
    }

    // Out of maximized first if needed: Mutter sizes a window that is still leaving the
    // maximized state as a maximized one, so the rectangle is asked again once it has left it
    _moveResize(win, rect) {
        const apply = () => {
            win.move_frame(true, rect.x, rect.y);
            win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
        };
        if (win.get_maximize_flags()) {
            win.unmaximize();
            const owner = {timeout: 0};
            const stop = () => {
                win.disconnectObject(owner);
                if (owner.timeout)
                    GLib.source_remove(owner.timeout);
                owner.timeout = 0;
            };
            win.connectObject('size-changed', () => {
                stop();
                apply();
            }, owner);
            owner.timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
                owner.timeout = 0;
                stop();
                return GLib.SOURCE_REMOVE;
            });
        }
        apply();
    }

    // The window grows or shrinks from where it was, once it has its new size
    _animate(win, from) {
        const actor = win.get_compositor_private();
        if (!actor || !St.Settings.get().enable_animations || from.width <= 0 || from.height <= 0)
            return;
        const done = () => {
            win.disconnectObject(actor);
            if (timeout)
                GLib.source_remove(timeout);
            timeout = 0;
        };
        let timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            timeout = 0;
            done();
            return GLib.SOURCE_REMOVE;
        });
        win.connectObject('size-changed', () => {
            done();
            global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
                const to = win.get_frame_rect();
                if (!actor.get_stage() || to.width <= 0 || to.height <= 0)
                    return GLib.SOURCE_REMOVE;
                const scaleX = from.width / to.width;
                const scaleY = from.height / to.height;
                // The frame sits inside the actor (shadows): its corner must start where it was
                actor.set_pivot_point(0, 0);
                actor.set({
                    scale_x: scaleX,
                    scale_y: scaleY,
                    translation_x: from.x - actor.x - (to.x - actor.x) * scaleX,
                    translation_y: from.y - actor.y - (to.y - actor.y) * scaleY,
                });
                actor.ease({
                    scale_x: 1,
                    scale_y: 1,
                    translation_x: 0,
                    translation_y: 0,
                    duration: ANIMATION_TIME,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                });
                return GLib.SOURCE_REMOVE;
            });
        }, actor);
    }

    // Work area or gap changed: the tiled windows follow
    _queueRetile() {
        if (this._retileId)
            return;
        this._retileId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._retileId = 0;
            if (this._drag || this._resize)
                return GLib.SOURCE_REMOVE;
            for (const win of global.display.list_all_windows()) {
                const state = this.state(win);
                if (!state || (isFull(state.zone) && !state.fill))
                    continue;
                const rect = zoneRect(state.zone, win.get_work_area_for_monitor(state.monitor), this._gap());
                state.rect = rect;
                state.time = now();
                if (!sameRect(rect, win.get_frame_rect()))
                    win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    // ----- Shortcuts -----
    // Left/right: a half on that side; on the other side, the window gets its own size back;
    // from the edge, to the next monitor; thirds and quarters move one step
    _horizontal(dir) {
        const win = this._focused();
        if (!win)
            return;
        const state = this.state(win);
        if (!state || isFull(state.zone)) {
            this.tile(win, [dir < 0 ? 0 : 1 / 2, 0, 1 / 2, 1], win.get_monitor(), {assist: true});
            return;
        }
        const [x, y, w, h] = state.zone;
        if (dir < 0 ? near(x, 0) : near(x + w, 1)) {
            const next = global.display.get_monitor_neighbor_index(win.get_monitor(),
                dir < 0 ? Meta.DisplayDirection.LEFT : Meta.DisplayDirection.RIGHT);
            if (next >= 0)
                this.tile(win, [dir < 0 ? 1 - w : 0, y, w, h], next);
            return;
        }
        if (near(w, 1 / 2) && near(h, 1)) {
            this.untile(win);
            return;
        }
        this.tile(win, [Math.min(Math.max(x + dir * w, 0), 1 - w), y, w, h], win.get_monitor(), {assist: true});
    }

    // Up: maximize; a full-height tile keeps its top half, a bottom piece gets the full height
    _up() {
        const win = this._focused();
        if (!win || win.is_maximized())
            return;
        const state = this.state(win);
        if (!state) {
            this.tile(win, FULL);
            return;
        }
        const [x, y, w, h] = state.zone;
        if (near(h, 1))
            this.tile(win, [x, 0, w, 1 / 2], state.monitor, {assist: true});
        else if (y > 0.01)
            this.tile(win, [x, 0, w, 1], state.monitor, {assist: true});
        else
            this.tile(win, FULL);
    }

    // Down: back to its own size from maximized, bottom half of a full-height tile, full height
    // for a top piece, otherwise minimized
    _down() {
        const win = this._focused();
        if (!win)
            return;
        if (win.is_maximized()) {
            this.untile(win);
            return;
        }
        const state = this.state(win);
        if (!state) {
            win.minimize();
            return;
        }
        const [x, y, w, h] = state.zone;
        if (near(h, 1))
            this.tile(win, [x, 1 / 2, w, 1 / 2], state.monitor, {assist: true});
        else if (near(y, 0))
            this.tile(win, [x, 0, w, 1], state.monitor, {assist: true});
        else
            win.minimize();
    }

    // ----- Drag -----
    _grabBegin(win, op) {
        op &= ~UNCONSTRAINED;
        this._closeAssist();
        if (!tileable(win))
            return;
        if (op === Meta.GrabOp.MOVING || op === Meta.GrabOp.KEYBOARD_MOVING)
            this._dragBegin(win, op === Meta.GrabOp.MOVING);
        else if (RESIZE_OPS.has(op))
            this._resizeBegin(win);
    }

    _grabEnd(win) {
        if (this._drag && (this._drag.win === win || !win))
            this._dragEnd();
        if (this._resize && (this._resize.win === win || !win))
            this._resizeEnd();
    }

    _dragBegin(win, pointer) {
        if (this._drag)
            this._dragEnd(true);
        const [px] = global.get_pointer();
        const frame = win.get_frame_rect();
        const drag = {win, pointer, zone: null, monitor: -1, laterId: 0, timer: 0,
            rel: frame.width > 0 ? Math.min(Math.max((px - frame.x) / frame.width, 0), 1) : 0.5};
        this._drag = drag;
        // Auto-tiling: the window keeps its size, the one under the pointer is the target
        if (this._auto?.has(win)) {
            drag.auto = true;
            drag.target = null;
            this._auto.dragging = win;
            if (pointer) {
                drag.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
                    this._autoDragMotion(drag);
                    return GLib.SOURCE_CONTINUE;
                });
            }
            return;
        }
        // A tiled or maximized window gets its own size back, under the pointer at the same place
        // along its width (Mutter keeps moving it from where it was: corrected before each frame)
        const state = this.state(win);
        if (state || win.get_maximize_flags()) {
            delete win._materialTile;
            if (win.get_maximize_flags())
                win.unmaximize();
            if (state?.untiled) {
                const {width, height} = state.untiled;
                win.move_resize_frame(true, Math.round(px - drag.rel * width), frame.y, width, height);
            }
            win.connectObject(
                'position-changed', () => this._follow(drag),
                'size-changed', () => {
                    drag.sized = true;
                    this._follow(drag);
                },
                drag);
        }
        if (!pointer)
            return;
        if (this._settings.get_boolean('tiling-layout-picker'))
            this._picker.begin();
        drag.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            this._dragMotion(drag);
            return GLib.SOURCE_CONTINUE;
        });
    }

    _follow(drag) {
        if (drag.laterId || this._drag !== drag)
            return;
        drag.laterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            drag.laterId = 0;
            if (this._drag !== drag)
                return GLib.SOURCE_REMOVE;
            const frame = drag.win.get_frame_rect();
            const [px] = global.get_pointer();
            const x = Math.round(px - drag.rel * frame.width);
            if (Math.abs(x - frame.x) <= 1)
                return GLib.SOURCE_REMOVE;
            // Once its size is back, Mutter keeps moving it from an anchor of its own: close to
            // ours, that one is kept (correcting it on every move would make it shake)
            if (drag.sized && Math.abs(x - frame.x) <= FOLLOW_SLACK && frame.width > 0)
                drag.rel = (px - frame.x) / frame.width;
            else
                drag.win.move_frame(true, x, frame.y);
            return GLib.SOURCE_REMOVE;
        });
    }

    _dragMotion(drag) {
        const [x, y] = global.get_pointer();
        if (x === drag.x && y === drag.y)
            return;
        drag.x = x;
        drag.y = y;
        let monitor = global.display.get_current_monitor();
        let zone;
        const picked = this._picker.track(x, y);
        if (this._picker.shown) {
            zone = picked;
            monitor = Main.layoutManager.primaryIndex;
        } else {
            zone = this._edgeZone(x, y, monitor);
        }
        if (sameZone(zone, drag.zone) && monitor === drag.monitor)
            return;
        drag.zone = zone;
        drag.monitor = monitor;
        if (!zone) {
            this._preview.hide();
            return;
        }
        const area = drag.win.get_work_area_for_monitor(monitor);
        this._preview.show(drag.win, isFull(zone)
            ? {x: area.x, y: area.y, width: area.width, height: area.height}
            : zoneRect(zone, area, this._gap()));
    }

    _autoDragMotion(drag) {
        const [x, y] = global.get_pointer();
        if (x === drag.x && y === drag.y)
            return;
        drag.x = x;
        drag.y = y;
        const target = this._auto?.dragTarget(drag.win, x, y) ?? null;
        if (target?.win === drag.target?.win && target?.monitor === drag.target?.monitor)
            return;
        drag.target = target;
        if (target)
            this._preview.show(drag.win, target.rect);
        else
            this._preview.hide();
    }

    // Side edges: halves, quarters near the corners; top edge (or the bar): maximized
    _edgeZone(x, y, index) {
        const geometry = Main.layoutManager.monitors[index];
        const area = Main.layoutManager.getWorkAreaForMonitor(index);
        const edge = direction => global.display.get_monitor_neighbor_index(index, direction) >= 0 ? INNER_EDGE : EDGE;
        const left = x <= geometry.x + edge(Meta.DisplayDirection.LEFT);
        const right = x >= geometry.x + geometry.width - 1 - edge(Meta.DisplayDirection.RIGHT);
        if (left || right) {
            const side = left ? 0 : 1 / 2;
            if (y <= area.y + CORNER)
                return [side, 0, 1 / 2, 1 / 2];
            if (y >= area.y + area.height - CORNER)
                return [side, 1 / 2, 1 / 2, 1 / 2];
            return [side, 0, 1 / 2, 1];
        }
        if (y <= Math.max(area.y, geometry.y + edge(Meta.DisplayDirection.UP)))
            return FULL;
        return null;
    }

    _dragEnd(cancel = false) {
        const drag = this._drag;
        this._drag = null;
        if (drag.timer)
            GLib.source_remove(drag.timer);
        if (drag.laterId)
            global.compositor.get_laters().remove(drag.laterId);
        drag.win.disconnectObject(drag);
        this._preview.hide();
        this._picker.end();
        if (drag.auto) {
            if (this._auto)
                this._auto.drop(drag.win, cancel ? null : drag.target);
            return;
        }
        if (!cancel && drag.zone && drag.win.get_compositor_private())
            this.tile(drag.win, drag.zone, drag.monitor, {assist: !isFull(drag.zone)});
    }

    // ----- Resizing together -----
    // The tiled windows next to the resized one follow its edges: those touching it, and those
    // lined up with it (the other quarter of the same column)
    _resizeBegin(win) {
        const state = this.state(win);
        if (!state || isFull(state.zone))
            return;
        const others = this._tiled(win.get_workspace(), state.monitor).filter(w => w !== win)
            .map(w => ({win: w, start: rectOf(w.get_frame_rect()), last: null}));
        this._resize = {win, start: rectOf(win.get_frame_rect()), others};
        win.connectObject('size-changed', () => this._resizeMotion(), this._resize);
    }

    _resizeMotion() {
        const resize = this._resize;
        const gap = this._gap();
        const edges = r => ({x: r.x, x2: r.x + r.width, y: r.y, y2: r.y + r.height});
        const before = edges(resize.start);
        const after = edges(resize.win.get_frame_rect());
        const touching = (a, b) => near(a, b, 4);
        for (const other of resize.others) {
            const e = edges(other.start);
            for (const [low, high] of [['x', 'x2'], ['y', 'y2']]) {
                if (after[low] !== before[low]) {
                    if (touching(e[high] + gap, before[low]))
                        e[high] = after[low] - gap;
                    if (touching(e[low], before[low]))
                        e[low] = after[low];
                }
                if (after[high] !== before[high]) {
                    if (touching(e[low], before[high] + gap))
                        e[low] = after[high] + gap;
                    if (touching(e[high], before[high]))
                        e[high] = after[high];
                }
            }
            const rect = {x: e.x, y: e.y, width: e.x2 - e.x, height: e.y2 - e.y};
            if (rect.width <= 0 || rect.height <= 0 || sameRect(rect, other.last ?? other.start))
                continue;
            other.last = rect;
            other.win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
        }
    }

    // Their zones follow the new sizes (for a work area change or a shortcut afterwards)
    _resizeEnd() {
        const resize = this._resize;
        this._resize = null;
        resize.win.disconnectObject(resize);
        const gap = this._gap();
        const update = (win, rect) => {
            const state = win._materialTile;
            if (!state)
                return;
            state.zone = rectZone(rect, win.get_work_area_for_monitor(state.monitor), gap);
            state.rect = rect;
            state.time = now();
        };
        update(resize.win, rectOf(resize.win.get_frame_rect()));
        for (const other of resize.others) {
            if (other.last)
                update(other.win, other.last);
        }
        if (this._auto?.has(resize.win))
            this._auto.resized(resize.win);
    }

    // ----- Snap assist -----
    _queueAssist(win, monitor) {
        this._closeAssist();
        // Once the window is in place (and its thumbnail with it)
        this._assistId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            this._assistId = 0;
            this._openAssist(win, monitor);
            return GLib.SOURCE_REMOVE;
        });
    }

    _openAssist(win, monitor) {
        const workspace = win.get_workspace();
        if (!this._on || this._drag || Main.overview.visible || !win.get_compositor_private() ||
            workspace !== global.workspace_manager.get_active_workspace())
            return;
        const tiled = this._tiled(workspace, monitor);
        const zone = freeZone(tiled.map(w => w._materialTile.zone));
        if (!zone)
            return;
        const windows = global.display.get_tab_list(Meta.TabList.NORMAL, workspace)
            .filter(w => tileable(w) && !tiled.includes(w));
        if (!windows.length)
            return;
        const rect = zoneRect(zone, win.get_work_area_for_monitor(monitor), this._gap());
        this._assist = new SnapAssist(rect, monitor, windows, picked => {
            this._closeAssist();
            this.tile(picked, zone, monitor, {assist: true});
            picked.activate(global.get_current_time());
        }, () => this._closeAssist());
    }

    get assist() {
        return this._assist;
    }

    _closeAssist() {
        if (this._assistId)
            GLib.source_remove(this._assistId);
        this._assistId = 0;
        this._assist?.destroy();
        this._assist = null;
    }
}
