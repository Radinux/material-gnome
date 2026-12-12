// Material GNOME (extension) — compagnon du thème Material You.
// 1. Ajoute « material-attached » à la barre du haut quand une fenêtre de l'espace actif
//    est maximisée ou en plein écran sur l'écran principal (le thème colle alors la barre au bord).
// 2. Ajoute « material-active » au point de l'espace de travail actif (le thème le colore en primary).
// 3. Dock flottant façon étagère ChromeOS, avec aperçus des fenêtres au survol (dock.js).
// 4. Alt+Tab à grandes miniatures des fenêtres (switcher.js).
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {MaterialDock} from './dock.js';
import {MaterialSwitcher} from './switcher.js';

const ATTACHED = 'material-attached';
const ACTIVE_DOT = 'material-active';

function isMaximized(win) {
    if (typeof win.is_maximized === 'function')
        return win.is_maximized();
    return Boolean(win.maximized_vertically && win.maximized_horizontally);
}

// Le conteneur des points : le descendant du bouton Activités dont les enfants ont un `_dot`.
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

export default class MaterialGnomeExtension extends Extension {
    enable() {
        this._windowSignals = new Map();
        this._dotSignals = new Map();
        this._signals = [];
        const connect = (obj, sig, cb) => this._signals.push([obj, obj.connect(sig, cb)]);
        this._settings = this.getSettings();
        connect(this._settings, 'changed::panel-attach-maximized', () => this._update());
        connect(this._settings, 'changed::dock-enabled', () => this._syncDock());

        // Barre collée quand une fenêtre est maximisée
        connect(global.display, 'window-created', (_d, win) => this._watch(win));
        connect(global.display, 'restacked', () => this._update());
        connect(global.workspace_manager, 'active-workspace-changed', () => this._update());
        connect(Main.overview, 'showing', () => this._update());
        connect(Main.overview, 'hidden', () => this._update());
        for (const actor of global.get_window_actors())
            this._watch(actor.meta_window);
        this._update();

        // Point d'espace de travail actif
        this._indicators = findWorkspaceIndicators(Main.panel.statusArea.activities);
        if (this._indicators) {
            connect(this._indicators, 'child-added', (_a, child) => this._watchDot(child));
            connect(this._indicators, 'child-removed', (_a, child) => this._unwatchDot(child));
            for (const dot of this._indicators.get_children())
                this._watchDot(dot);
        }

        this._dock = null;
        this._syncDock();
        this._switcher = new MaterialSwitcher(this._settings);
    }

    _syncDock() {
        const enabled = this._settings.get_boolean('dock-enabled');
        if (enabled && !this._dock) {
            this._dock = new MaterialDock(this._settings);
        } else if (!enabled && this._dock) {
            this._dock.destroy();
            this._dock = null;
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

    disable() {
        this._switcher?.destroy();
        this._switcher = null;
        this._dock?.destroy();
        this._dock = null;
        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = [];
        for (const win of [...this._windowSignals.keys()])
            this._unwatch(win);
        this._windowSignals = null;
        for (const dot of [...this._dotSignals.keys()]) {
            dot._dot?.remove_style_class_name(ACTIVE_DOT);
            this._unwatchDot(dot);
        }
        this._dotSignals = null;
        this._indicators = null;
        Main.panel?.remove_style_class_name(ATTACHED);
        this._settings = null;
    }
}
