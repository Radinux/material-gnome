// Dock Material You façon étagère ChromeOS, mais flottant : bouton lanceur à gauche,
// applis (favoris puis applis ouvertes) centrées, aperçus des fenêtres au survol.
// Il réserve sa place en bas de l'écran : les fenêtres maximisées s'arrêtent au-dessus.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as AppDisplay from 'resource:///org/gnome/shell/ui/appDisplay.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';

const ICON_SIZE = 36;
const PREVIEW_WIDTH = 224;
const PREVIEW_HEIGHT = 140;
const HOVER_DELAY = 300;   // ms avant d'ouvrir les aperçus
const LEAVE_DELAY = 250;   // ms de grâce pour passer de l'icône aux aperçus
const PREVIEW_GAP = 8;     // px entre le dock et les aperçus

// Fenêtres d'une appli sur l'espace de travail actif, la plus récente d'abord
function windowsOf(app) {
    const ws = global.workspace_manager.get_active_workspace();
    return app.get_windows().filter(w =>
        !w.skip_taskbar && (w.is_on_all_workspaces() || w.get_workspace() === ws));
}

const DockIcon = GObject.registerClass(
class MaterialDockIcon extends AppDisplay.AppIcon {
    _init(app, previews) {
        super._init(app, {
            setSizeManually: true,
            showLabel: false,
            isDraggable: false,
            popupMenuSide: St.Side.BOTTOM,
        });
        this.add_style_class_name('material-dock-icon');
        this.icon.setIconSize(ICON_SIZE);
        this.connect('notify::hover', () => previews.sync());
        this.connect('menu-state-changed', (_icon, open) => {
            if (open)
                previews.close();
        });
    }

    // Comme l'étagère ChromeOS : un clic sur l'appli au premier plan la réduit
    // (ou passe à sa fenêtre suivante si elle en a plusieurs).
    activate(button) {
        const app = this.app;
        const event = Clutter.get_current_event();
        const ctrl = event && (event.get_state() & Clutter.ModifierType.CONTROL_MASK) !== 0;
        const newWindow = app.can_open_new_window() && app.state === Shell.AppState.RUNNING &&
            (ctrl || button === Clutter.BUTTON_MIDDLE);
        const windows = windowsOf(app);
        const focused = Shell.WindowTracker.get_default().focus_app === app;

        if (newWindow) {
            this.animateLaunch();
            app.open_new_window(-1);
        } else if (windows.length === 0) {
            if (app.state === Shell.AppState.STOPPED)
                this.animateLaunch();
            app.activate();
        } else if (focused && !Main.overview.visible) {
            if (windows.length === 1)
                windows[0].minimize();
            else
                Main.activateWindow(windows[windows.length - 1]);
        } else {
            Main.activateWindow(windows[0]);
        }
        Main.overview.hide();
    }
});

// Bulle d'aperçus au-dessus d'une icône : une miniature par fenêtre (clic pour y aller,
// croix pour la fermer), ou le nom de l'appli si elle n'a pas de fenêtre.
class Previews {
    constructor(dock) {
        this._dock = dock;
        this._icon = null;
        this._timeoutId = 0;
        this.actor = new St.BoxLayout({
            style_class: 'material-dock-preview',
            reactive: true,
            track_hover: true,
            visible: false,
        });
        this.actor.connect('notify::hover', () => this.sync());
        Main.layoutManager.addTopChrome(this.actor);
    }

    _hoveredIcon() {
        return this._dock.icons().find(icon => icon.hover && !icon._menu?.isOpen) ?? null;
    }

    sync() {
        this._clearTimeout();
        const icon = this._hoveredIcon();
        if (icon) {
            if (this.actor.visible) {
                if (icon !== this._icon)
                    this._open(icon);
                return;
            }
            this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOVER_DELAY, () => {
                this._timeoutId = 0;
                if (this._hoveredIcon() === icon)
                    this._open(icon);
                return GLib.SOURCE_REMOVE;
            });
        } else if (this.actor.visible && !this.actor.hover) {
            this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, LEAVE_DELAY, () => {
                this._timeoutId = 0;
                if (!this.actor.hover && !this._hoveredIcon())
                    this.close();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    // Ouvre les aperçus d'une icône (utilisé aussi pour l'aperçu hors écran des tests)
    _open(icon) {
        if (this._icon !== icon) {
            this._icon?.app.disconnectObject(this);
            icon.app.connectObject('windows-changed', () => {
                if (this.actor.visible)
                    this._fill(icon);
            }, this);
        }
        this._icon = icon;
        this._fill(icon);
        if (!this.actor.visible) {
            this.actor.opacity = 0;
            this.actor.show();
            this.actor.ease({opacity: 255, duration: 120, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        }
    }

    _fill(icon) {
        this.actor.destroy_all_children();
        const windows = windowsOf(icon.app);
        if (windows.length === 0) {
            this.actor.add_style_class_name('material-dock-preview-name-only');
            this.actor.add_child(new St.Label({
                text: icon.app.get_name(),
                style_class: 'material-dock-preview-name',
            }));
        } else {
            this.actor.remove_style_class_name('material-dock-preview-name-only');
            for (const win of windows)
                this.actor.add_child(this._item(win));
        }
        this._place(icon);
    }

    _item(win) {
        const item = new St.Button({style_class: 'material-dock-preview-item', can_focus: true});
        const box = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL});

        const header = new St.BoxLayout({style_class: 'material-dock-preview-header'});
        const title = new St.Label({
            text: win.get_title() ?? '',
            style_class: 'material-dock-preview-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        const close = new St.Button({
            style_class: 'material-dock-preview-close',
            child: new St.Icon({icon_name: 'window-close-symbolic'}),
            y_align: Clutter.ActorAlign.CENTER,
        });
        close.connect('clicked', () => win.delete(global.get_current_time()));
        header.add_child(title);
        header.add_child(close);

        box.add_child(header);
        box.add_child(this._thumbnail(win));
        item.set_child(box);
        item.connect('clicked', () => {
            Main.activateWindow(win);
            this.close();
        });
        return item;
    }

    // Miniature recadrée sur le cadre de la fenêtre (sans son ombre)
    _thumbnail(win) {
        const bin = new St.Widget({
            style_class: 'material-dock-preview-thumb',
            layout_manager: new Clutter.BinLayout(),
            width: PREVIEW_WIDTH,
            height: PREVIEW_HEIGHT,
        });
        const actor = win.get_compositor_private();
        if (!actor)
            return bin;
        const frame = win.get_frame_rect();
        const buffer = win.get_buffer_rect();
        if (frame.width <= 0 || frame.height <= 0)
            return bin;
        const scale = Math.min(PREVIEW_WIDTH / frame.width, PREVIEW_HEIGHT / frame.height, 1);
        const holder = new St.Widget({
            width: Math.round(frame.width * scale),
            height: Math.round(frame.height * scale),
            clip_to_allocation: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        holder.add_child(new Clutter.Clone({
            source: actor,
            x: Math.round((buffer.x - frame.x) * scale),
            y: Math.round((buffer.y - frame.y) * scale),
            width: Math.round(buffer.width * scale),
            height: Math.round(buffer.height * scale),
        }));
        bin.add_child(holder);
        return bin;
    }

    _place(icon) {
        const monitor = Main.layoutManager.primaryMonitor;
        const [iconX] = icon.get_transformed_position();
        const [iconWidth] = icon.get_transformed_size();
        const [, barY] = this._dock.bar.get_transformed_position();
        const [, width] = this.actor.get_preferred_width(-1);
        const [, height] = this.actor.get_preferred_height(width);
        let x = Math.round(iconX + iconWidth / 2 - width / 2);
        x = Math.max(monitor.x + PREVIEW_GAP, Math.min(x, monitor.x + monitor.width - width - PREVIEW_GAP));
        this.actor.set_position(x, Math.round(barY - height - PREVIEW_GAP));
    }

    close() {
        this._clearTimeout();
        this._icon?.app.disconnectObject(this);
        this._icon = null;
        this.actor.remove_all_transitions();
        this.actor.hide();
        this.actor.destroy_all_children();
    }

    _clearTimeout() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
    }

    destroy() {
        this.close();
        Main.layoutManager.removeChrome(this.actor);
        this.actor.destroy();
    }
}

export class MaterialDock {
    constructor() {
        this._icons = new Map();   // id d'appli → DockIcon

        this.actor = new St.Widget({
            name: 'materialDock',
            style_class: 'material-dock-container',
            layout_manager: new Clutter.BinLayout(),
        });
        this.bar = new St.Widget({
            style_class: 'material-dock',
            layout_manager: new Clutter.BinLayout(),
            reactive: true,
            x_expand: true,
        });
        this.actor.add_child(this.bar);

        // Lanceur : un anneau, comme ChromeOS ; ouvre/ferme la grille d'applis
        this._launcher = new St.Button({
            style_class: 'material-dock-launcher',
            accessible_name: 'Applications',
            can_focus: true,
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Widget({style_class: 'material-dock-launcher-ring'}),
        });
        this._launcher.connect('clicked', () => {
            if (Main.overview.visible && Main.overview.dash.showAppsButton.checked)
                Main.overview.hide();
            else
                Main.overview.showApps();
        });

        this._box = new St.BoxLayout({
            style_class: 'material-dock-apps',
            x_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.bar.add_child(this._box);
        this.bar.add_child(this._launcher);

        this.previews = new Previews(this);

        Main.layoutManager.addChrome(this.actor, {affectsStruts: true, trackFullscreen: true});

        // Le dash de la vue d'ensemble ferait doublon
        Main.overview.dash.hide();
        Main.overview.dash.set_height(0);

        const appSystem = Shell.AppSystem.get_default();
        appSystem.connectObject(
            'installed-changed', () => this._redisplay(),
            'app-state-changed', () => this._redisplay(), this);
        AppFavorites.getAppFavorites().connectObject('changed', () => this._redisplay(), this);
        Shell.WindowTracker.get_default().connectObject('notify::focus-app', () => this._syncFocus(), this);
        global.workspace_manager.connectObject('active-workspace-changed', () => this.previews.close(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._reposition(), this);
        Main.overview.connectObject(
            'showing', () => {
                this.previews.close();
                this._syncLauncher();
            },
            'hidden', () => this._syncLauncher(), this);
        Main.overview.dash.showAppsButton.connectObject('notify::checked', () => this._syncLauncher(), this);
        this.actor.connect('notify::height', () => this._reposition());

        this._redisplay();
        this._reposition();
    }

    icons() {
        return [...this._icons.values()];
    }

    _redisplay() {
        const favorites = AppFavorites.getAppFavorites().getFavorites();
        const apps = [...favorites];
        for (const app of Shell.AppSystem.get_default().get_running()) {
            if (!apps.includes(app))
                apps.push(app);
        }

        const ids = apps.map(app => app.get_id());
        for (const [id, icon] of this._icons) {
            if (!ids.includes(id)) {
                if (this.previews._icon === icon)
                    this.previews.close();
                icon.destroy();
                this._icons.delete(id);
            }
        }
        apps.forEach((app, index) => {
            let icon = this._icons.get(app.get_id());
            if (!icon) {
                icon = new DockIcon(app, this.previews);
                this._icons.set(app.get_id(), icon);
                this._box.insert_child_at_index(icon, index);
            } else if (this._box.get_child_at_index(index) !== icon) {
                this._box.set_child_at_index(icon, index);
            }
        });
        this._syncFocus();
    }

    _syncFocus() {
        const focusApp = Shell.WindowTracker.get_default().focus_app;
        for (const icon of this._icons.values()) {
            if (icon.app === focusApp)
                icon.add_style_class_name('focused');
            else
                icon.remove_style_class_name('focused');
        }
    }

    _syncLauncher() {
        const open = Main.overview.visible && Main.overview.dash.showAppsButton.checked;
        if (open)
            this._launcher.add_style_pseudo_class('checked');
        else
            this._launcher.remove_style_pseudo_class('checked');
    }

    _reposition() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        this.actor.set_width(monitor.width);
        const [, height] = this.actor.get_preferred_height(monitor.width);
        this.actor.set_position(monitor.x, monitor.y + monitor.height - height);
    }

    destroy() {
        Shell.AppSystem.get_default().disconnectObject(this);
        AppFavorites.getAppFavorites().disconnectObject(this);
        Shell.WindowTracker.get_default().disconnectObject(this);
        global.workspace_manager.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        Main.overview.disconnectObject(this);
        Main.overview.dash.showAppsButton.disconnectObject(this);

        this.previews.destroy();
        Main.layoutManager.removeChrome(this.actor);
        this.actor.destroy();
        this._icons.clear();

        Main.overview.dash.set_height(-1);
        Main.overview.dash.show();
    }
}
