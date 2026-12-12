// Material You top bar (the islands' style is in the shell theme):
// - "material-attached" on the bar when a window of the active workspace is maximized or
//   fullscreen on the primary monitor (setting panel-attach-maximized): the theme attaches it to the edge;
// - "material-active" on the active workspace dot: the theme colors it with primary;
// - quick settings: when a submenu opens, GNOME darkens the rest (-40 %); in the light style
//   that turns into a dirty grey, so we lighten it instead (light veil, like an M3 scrim on light).
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import St from 'gi://St';

import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const ATTACHED = 'material-attached';
const ACTIVE_DOT = 'material-active';
const DIM_DARK = -0.4;  // GNOME's value
const DIM_LIGHT = 0.35; // lightening in the light style

// GNOME's _setDimmed (quickSettings.js), with a direction that depends on the style
function setDimmed(dim) {
    const light = St.Settings.get().color_scheme !== St.SystemColorScheme.PREFER_DARK;
    const val = Math.round(127 * (1 + (dim ? 1 : 0) * (light ? DIM_LIGHT : DIM_DARK)));
    const color = new Cogl.Color({red: val, green: val, blue: val, alpha: 255});
    this._boxPointer.ease_property('@effects.dim.brightness', color, {
        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        duration: BoxPointer.POPUP_ANIMATION_TIME,
        onStopped: () => (this._dimEffect.enabled = dim),
    });
    this._dimEffect.enabled = true;
}

function isMaximized(win) {
    if (typeof win.is_maximized === 'function')
        return win.is_maximized();
    return Boolean(win.maximized_vertically && win.maximized_horizontally);
}

// The dots container: the descendant of the Activities button whose children have a `_dot`.
function findWorkspaceIndicators(actor) {
    if (!actor)
        return null;
    const children = actor.get_children();
    if (children.length > 0 && children.every(c => c._dot))
        return actor;
    for (const child of children) {
        const found = findWorkspaceIndicators(child);
        if (found)
            return found;
    }
    return null;
}

export class MaterialPanel {
    constructor(settings) {
        this._settings = settings;
        this._windowSignals = new Map();
        this._dotSignals = new Map();
        this._signals = [];
        const connect = (obj, sig, cb) => this._signals.push([obj, obj.connect(sig, cb)]);
        connect(settings, 'changed::panel-attach-maximized', () => this._update());

        // Attached bar when a window is maximized
        connect(global.display, 'window-created', (_d, win) => this._watch(win));
        connect(global.display, 'restacked', () => this._update());
        connect(global.workspace_manager, 'active-workspace-changed', () => this._update());
        connect(Main.overview, 'showing', () => this._update());
        connect(Main.overview, 'hidden', () => this._update());
        for (const actor of global.get_window_actors())
            this._watch(actor.meta_window);
        this._update();

        // Quick settings: light veil instead of grey in the light style
        this._qsMenu = Main.panel.statusArea.quickSettings?.menu;
        if (this._qsMenu?._dimEffect && typeof this._qsMenu._setDimmed === 'function')
            this._qsMenu._setDimmed = setDimmed;
        else
            this._qsMenu = null;

        // Active workspace dot
        this._indicators = findWorkspaceIndicators(Main.panel.statusArea.activities);
        if (this._indicators) {
            connect(this._indicators, 'child-added', (_a, child) => this._watchDot(child));
            connect(this._indicators, 'child-removed', (_a, child) => this._unwatchDot(child));
            for (const dot of this._indicators.get_children())
                this._watchDot(dot);
        }
    }

    _watch(win) {
        if (!win || this._windowSignals.has(win))
            return;
        const ids = [
            win.connect('size-changed', () => this._update()),
            win.connect('notify::minimized', () => this._update()),
            win.connect('notify::fullscreen', () => this._update()),
            win.connect('workspace-changed', () => this._update()),
            win.connect('unmanaged', () => {
                this._unwatch(win);
                this._update();
            }),
        ];
        this._windowSignals.set(win, ids);
    }

    _unwatch(win) {
        const ids = this._windowSignals.get(win);
        if (!ids)
            return;
        for (const id of ids)
            win.disconnect(id);
        this._windowSignals.delete(win);
    }

    _update() {
        if (!Main.panel)
            return;
        let attached = false;
        if (!Main.overview.visible && this._settings.get_boolean('panel-attach-maximized')) {
            const ws = global.workspace_manager.get_active_workspace();
            const primary = Main.layoutManager.primaryIndex;
            attached = ws.list_windows().some(win =>
                win.get_monitor() === primary &&
                !win.minimized &&
                win.showing_on_its_workspace() &&
                (isMaximized(win) || win.fullscreen));
        }
        if (attached)
            Main.panel.add_style_class_name(ATTACHED);
        else
            Main.panel.remove_style_class_name(ATTACHED);
    }

    _watchDot(dot) {
        if (!dot?._dot || this._dotSignals.has(dot))
            return;
        const update = () => {
            if (dot.expansion > 0.5)
                dot._dot.add_style_class_name(ACTIVE_DOT);
            else
                dot._dot.remove_style_class_name(ACTIVE_DOT);
        };
        this._dotSignals.set(dot, dot.connect('notify::expansion', update));
        update();
    }

    _unwatchDot(dot) {
        const id = this._dotSignals.get(dot);
        if (id === undefined)
            return;
        dot.disconnect(id);
        this._dotSignals.delete(dot);
    }

    destroy() {
        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = [];
        for (const win of [...this._windowSignals.keys()])
            this._unwatch(win);
        for (const dot of [...this._dotSignals.keys()]) {
            dot._dot?.remove_style_class_name(ACTIVE_DOT);
            this._unwatchDot(dot);
        }
        this._indicators = null;
        if (this._qsMenu)
            delete this._qsMenu._setDimmed; // back to GNOME's (prototype)
        this._qsMenu = null;
        Main.panel?.remove_style_class_name(ATTACHED);
    }
}
