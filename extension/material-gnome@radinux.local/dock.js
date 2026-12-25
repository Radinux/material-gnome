// Material You dock like the ChromeOS shelf, but floating: launcher button on the left,
// apps (favorites, then running apps) centered, window previews on hover,
// drag and drop to reorder favorites (or pin an app dragged from the app grid).
// Without auto-hide it reserves its space at the bottom of the screen: maximized windows
// stop above it. Settings: schema org.gnome.shell.extensions.material-gnome (prefs.js).
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {actorTarget, popupTarget} from './warmup.js';
import {NotificationsButton} from './notifications.js';
import * as AppDisplay from 'resource:///org/gnome/shell/ui/appDisplay.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';

const PREVIEW_WIDTH = 224;
const PREVIEW_HEIGHT = 140;
const LEAVE_DELAY = 250;   // ms of grace to move from the icon to the previews
const PREVIEW_GAP = 8;     // px between the dock and the previews
// Names of the Compiz alike magic lamp effects (see _setLampTarget)
const LAMP_MINIMIZE = 'minimize-magic-lamp-effect';
const LAMP_UNMINIMIZE = 'unminimize-magic-lamp-effect';
const HIDE_DELAY = 400;    // ms before hiding the dock (auto-hide)
const PEEK_TIME = 1500;    // ms the hidden dock shows when a window is minimized (where it went)
const EDGE_SPEED = 1100;   // px a second: too many apps, the row scrolls this fast with the pointer at its very end
const EDGE_ZONE = 2;       // apps: the row scrolls with the pointer within this many apps' width of one of its ends
const EDGE_EASE = 6;       // the speed reaches its target in about 1/6 s, both ways (no jolt)
const CUT_CORNER = 8;      // px, the inner corners where the bell and the quick settings meet
const SIDE_GAP = 8;        // px kept between the apps and the launcher / the quick settings
const SLIDE_TIME = 200;    // ms of the show and hide animation
const ARRIVE_TIME = 350;   // ms: a new icon makes its room and grows in (emphasized decelerate)
const ARRIVE_SCALE = 0.4;  // … from this scale
const LEAVE_TIME = 250;    // ms: a removed icon shrinks to this scale and its room closes
const ARCMENU_UUID = 'arcmenu@arcmenu.com';
const ARCMENU_BUTTON_KEYS = ['menu-button', 'position-in-panel', 'multi-monitor', 'dash-to-panel-standalone'];
// GNOME's Extensions app, or Extension Manager (Flathub)
const EXTENSIONS_APPS = ['org.gnome.Extensions.desktop', 'com.mattjakeman.ExtensionManager.desktop'];

// Windows of an app on the active workspace, most recent first
function windowsOf(app) {
    const ws = global.workspace_manager.get_active_workspace();
    return app.get_windows().filter(w =>
        !w.skip_taskbar && (w.is_on_all_workspaces() || w.get_workspace() === ws));
}

const DockIcon = GObject.registerClass(
class MaterialDockIcon extends AppDisplay.AppIcon {
    _init(app, dock) {
        super._init(app, {
            setSizeManually: true,
            showLabel: false,
            isDraggable: true,
            popupMenuSide: St.Side.BOTTOM,
        });
        this.add_style_class_name('material-dock-icon');
        this._dock = dock;
        this._updateRunningStyle();
        this.icon.setIconSize(dock.appIconSize);
        // The icon moves (added, removed, drag and drop, size): the windows must know
        this.connect('notify::allocation', () => dock.queueIconGeometry());
        this.syncPadding();
        this.connect('notify::hover', () => dock.previews.sync());
        this.connect('menu-state-changed', (_icon, open) => {
            if (open)
                dock.previews.close();
            dock.updateVisibility();
        });
    }

    // Separate workspaces: the dot only for an app with a window on this workspace
    _updateRunningStyle() {
        if (this._dock?.isolated)
            this._dot.visible = windowsOf(this.app).length > 0;
        else
            super._updateRunningStyle();
    }

    // Padding around the icon (setting); the running-app dot stays inside this padding
    syncPadding() {
        const padding = this._dock.appIconPadding;
        this.set_style(`padding: ${padding}px;`);
        this._dot.set_style(`offset-y: ${Math.max(padding - 1, 0)}px;`);
    }

    // Drag and drop: the icon keeps its size (not the app grid effect) and lets
    // the dock decide where to drop it
    getDragActor() {
        return this.app.create_icon_texture(this.icon.iconSize);
    }

    scaleAndFade() {
    }

    undoScaleAndFade() {
    }

    handleDragOver() {
        return DND.DragMotionResult.CONTINUE;
    }

    acceptDrop() {
        return false;
    }

    // Like the ChromeOS shelf: clicking the app in front minimizes it
    // (or moves to its next window if it has several).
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
        } else if (windows.length === 0 && this._dock.isolated && app.state === Shell.AppState.RUNNING &&
                   app.can_open_new_window()) {
            // Separate workspaces: its windows are elsewhere, a new one opens here
            this.animateLaunch();
            app.open_new_window(-1);
        } else if (windows.length === 0) {
            if (app.state === Shell.AppState.STOPPED)
                this.animateLaunch();
            app.activate();
        } else if (focused && !Main.overview.visible &&
                   this._dock.settings.get_boolean('dock-click-minimize')) {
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

// Previews bubble above an icon: one thumbnail per window (click to go to it,
// cross to close it), or the app name if it has no window.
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
        this.actor.connect('notify::visible', () => dock.updateVisibility());
        Main.layoutManager.addTopChrome(this.actor);
    }

    _hoveredIcon() {
        return this._dock.icons().find(icon => icon.hover && !icon._menu?.isOpen) ?? null;
    }

    sync() {
        this._clearTimeout();
        const icon = this._dock.settings.get_boolean('dock-previews') ? this._hoveredIcon() : null;
        if (icon) {
            if (this.actor.visible) {
                if (icon !== this._icon)
                    this._open(icon);
                return;
            }
            const delay = this._dock.settings.get_int('dock-preview-delay');
            this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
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

    // Opens the previews of an icon (also used by the headless preview of the tests)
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

        // Thumbnail width: a long title is ellipsized (…) instead of widening the bubble
        const header = new St.BoxLayout({style_class: 'material-dock-preview-header', width: PREVIEW_WIDTH});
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

    // Thumbnail cropped to the window frame (without its shadow)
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
        // Clone of the window's surfaces rather than of the window actor: a clone also paints the
        // effects of its source, and Compiz alike magic lamp deforms the window actor while it
        // minimizes or comes back (the thumbnail showed the animation). Looked up by type, not
        // taken as the first child: Blur my Shell's application blur puts its own actor below them.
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
    // Drawn once ahead (warmup.js): its menu, and the previews of the first shown app with windows
    warmTargets() {
        const previews = this.previews;
        return [popupTarget(this._menu), actorTarget(() => {
            const icon = this.icons().find(i => i.mapped && windowsOf(i.app).length > 0);
            if (!icon || previews.actor.visible)
                return null;
            previews._fill(icon);
            return [previews.actor];
        }, () => {
            // Opened meanwhile: left as it is
            if (previews._icon)
                return;
            previews.actor.hide();
            previews.actor.destroy_all_children();
        })];
    }

    constructor(settings) {
        this.settings = settings;
        this._icons = new Map();   // app id → DockIcon
        this._inOverview = Main.overview.visible;
        this._dragging = false;
        this._overlap = false;     // a window overlaps the dock ("intelligent" hiding)
        this._hideTimeoutId = 0;
        this._overlapLaterId = 0;
        this._geometryLaterId = 0;
        this._workspaceLaterId = 0;
        this._windowSignals = new Map();
        this._shown = true;
        this._fitLaterId = 0;

        // The container tracks the pointer for auto-hide (its margin counts too)
        this.actor = new St.Widget({
            name: 'materialDock',
            style_class: 'material-dock-container',
            layout_manager: new Clutter.BinLayout(),
            reactive: true,
            track_hover: true,
        });
        this.bar = new St.Widget({
            style_class: 'material-dock',
            layout_manager: new Clutter.BinLayout(),
            reactive: true,
            x_expand: true,
        });
        this.actor.add_child(this.bar);

        // Launcher: a ring, like ChromeOS; opens/closes the app grid. When ArcMenu is enabled, its own
        // button takes this place with the same look (see _syncArcMenu)
        this._launcher = new St.Button({
            style_class: 'material-dock-launcher',
            accessible_name: 'Applications',
            can_focus: true,
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Widget({style_class: 'material-dock-launcher-ring'}),
        });
        this._syncLauncherSize();
        this._launcher.connect('clicked', () => {
            // ArcMenu's entry point for other extensions (deleted when ArcMenu is disabled)
            if (typeof global.toggleArcMenu === 'function') {
                global.toggleArcMenu();
                return;
            }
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
        // Status area on the right ("quick settings in the dock" mode)
        this._status = new St.BoxLayout({
            style_class: 'material-dock-status',
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._qsMoved = null;
        this._bell = null;         // notifications (notifications.js), with the quick settings
        // Too many apps for their room: the row scrolls while the pointer is near one of its ends
        this._scroll = new St.ScrollView({
            style_class: 'material-dock-scroll',
            hscrollbar_policy: St.PolicyType.EXTERNAL,
            vscrollbar_policy: St.PolicyType.NEVER,
            reactive: true,
            x_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._scroll.set_child(this._box);
        this._scroll.connect('motion-event', (_actor, event) => {
            this._followPointer(event.get_coords()[0]);
            return Clutter.EVENT_PROPAGATE;
        });
        // (an icon's leave bubbles up here too: only leaving the row counts)
        this._scroll.connect('leave-event', (_actor, event) => {
            const related = event.get_related();
            if (!related || !this._scroll.contains(related))
                this._followPointer(null);
            return Clutter.EVENT_PROPAGATE;
        });
        this._edgeX = null;
        this._edgeSpeed = 0;
        this._edgeTimeline = new Clutter.Timeline({actor: this._scroll, duration: 1000, repeat_count: -1});
        this._edgeTimeline.connect('new-frame', () => this._edgeStep());

        this.bar.add_child(this._scroll);
        this.bar.add_child(this._launcher);
        this.bar.add_child(this._status);
        // The apps stay between the launcher and the quick settings
        for (const actor of [this.bar, this._launcher, this._status, this._box])
            actor.connect('notify::width', () => this._queueFit());

        this.previews = new Previews(this);
        this._buildMenu();

        // Drag and drop: the whole dock is the target; an empty slot shows where the icon
        // will land, and the dragged icon disappears from its original place while dragging
        this.bar._delegate = this;
        this._placeholder = null;
        this._dragSource = null;
        this._dropPos = -1;
        this._dragMonitor = {dragMotion: event => this._onDragMotion(event)};

        // Auto-hide: a one-pixel strip at the bottom of the screen brings the dock back
        this._revealZone = new St.Widget({reactive: true, track_hover: true, height: 1});
        this._revealZone.connect('notify::hover', () => this.updateVisibility());
        this.actor.connect('notify::hover', () => this.updateVisibility());

        this._autohide = null;
        this._applyAutohide();

        // The overview dash would be a duplicate
        Main.overview.dash.hide();
        Main.overview.dash.set_height(0);

        const appSystem = Shell.AppSystem.get_default();
        appSystem.connectObject(
            'installed-changed', () => this._redisplay(),
            'app-state-changed', () => this._redisplay(), this);
        AppFavorites.getAppFavorites().connectObject('changed', () => this._redisplay(), this);
        Shell.WindowTracker.get_default().connectObject(
            'notify::focus-app', () => this._syncFocus(),
            'tracked-windows-changed', () => {
                this.queueIconGeometry();
                this._queueWorkspaceSync();
            }, this);
        global.workspace_manager.connectObject('active-workspace-changed', () => this.previews.close(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._reposition(), this);
        Main.overview.connectObject(
            'showing', () => {
                this._inOverview = true;
                this.previews.close();
                this._syncLauncher();
                this.updateVisibility();
            },
            'hiding', () => {
                this._inOverview = false;
                this.updateVisibility();
            },
            'hidden', () => this._syncLauncher(), this);
        global.display.connectObject(
            'in-fullscreen-changed', () => this.updateVisibility(),
            'window-created', (_d, win) => this._watchWindow(win),
            'restacked', () => this._queueOverlap(),
            'notify::focus-window', () => this._queueOverlap(), this);
        global.workspace_manager.connectObject('active-workspace-changed', () => {
            this._queueOverlap();
            this._queueWorkspaceSync();
        }, this);
        for (const actor of global.get_window_actors())
            this._watchWindow(actor.meta_window);

        settings.connectObject(
            'changed::dock-icon-size', () => {
                for (const icon of this._icons.values())
                    icon.icon.setIconSize(this.appIconSize);
                this._queueFit();
                this._sizeQuickSettings();
                this._syncLauncherSize();
            },
            'changed::dock-show-running', () => this._redisplay(),
            'changed::dock-isolate-workspaces', () => this._redisplay(),
            'changed::dock-radius', () => this._syncShape(),
            'changed::dock-icon-padding', () => {
                for (const icon of this._icons.values())
                    icon.syncPadding();
                this._queueFit();
                this._sizeQuickSettings();
                this._syncLauncherSize();
            },
            'changed::dock-padding', () => this._syncShape(),
            'changed::dock-autohide', () => this._applyAutohide(),
            'changed::dock-intellihide-windows', () => this._queueOverlap(),
            'changed::dock-show-in-overview', () => {
                this._syncOverviewSpace();
                this.updateVisibility();
            },
            'changed::dock-previews', () => this.previews.close(), this);
        Main.overview.dash.showAppsButton.connectObject('notify::checked', () => this._syncLauncher(), this);
        this._arc = null;
        this._arcSettings = null;
        this._arcSyncId = 0;
        Main.extensionManager.connectObject('extension-state-changed', (_manager, extension) => {
            if (extension.uuid === ARCMENU_UUID)
                this._queueArcMenuSync();
        }, this);
        this._queueArcMenuSync();
        Main.overview.connectObject(
            'item-drag-begin', () => this._onItemDragBegin(),
            'item-drag-end', () => this._onItemDragEnd(),
            'item-drag-cancelled', () => this._onItemDragEnd(), this);
        this.actor.connect('notify::height', () => {
            this._reposition();
            this._syncOverviewSpace();
            this._liftPopups();
        });
        // Compiz alike magic lamp: the window must end in the icon, not at the screen edge
        global.window_manager.connectObject(
            'minimize', (_wm, actor) => {
                this._queueLampTarget(actor, LAMP_MINIMIZE);
                this._peek();
            },
            'unminimize', (_wm, actor) => this._queueLampTarget(actor, LAMP_UNMINIMIZE), this);
        // OSD and workspace switcher: created on demand in uiGroup
        Main.uiGroup.connectObject('child-added', (_group, actor) => {
            // Some are destroyed at once (before the later): not to be touched then
            let destroyed = false;
            const id = actor.connect('destroy', () => (destroyed = true));
            global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
                if (!destroyed) {
                    actor.disconnect(id);
                    this._liftPopup(actor);
                }
                return GLib.SOURCE_REMOVE;
            });
        }, this);
        this._liftPopups();

        this._syncShape();
        this._redisplay();
        this._syncQuickSettings();
        this._reposition();
        this._queueOverlap();
    }

    // Right click on the dock's background (not on an icon): Material GNOME's settings, or the
    // Extensions app. Opens above the pointer, like the desktop's own menu below it.
    _buildMenu() {
        this._menu = new PopupMenu.PopupMenu(Main.layoutManager.dummyCursor, 0.5, St.Side.BOTTOM);
        this._menu.actor.add_style_class_name('material-dock-menu');
        this._menu.addAction(_('Material GNOME Settings'),
            () => Extension.lookupByURL(import.meta.url)?.openPreferences());
        this._extensionsItem = this._menu.addAction(_('Extensions'), () => this._extensionsApp()?.activate());
        this._menu.connect('open-state-changed', () => this.updateVisibility());
        Main.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();
        this._menuManager = new PopupMenu.PopupMenuManager(this.bar);
        this._menuManager.addMenu(this._menu);
        this.bar.connect('button-press-event', (_actor, event) => {
            const background = [this.actor, this.bar, this._scroll, this._box, this._status];
            if (event.get_button() !== Clutter.BUTTON_SECONDARY ||
                !background.includes(global.stage.get_event_actor(event)))
                return Clutter.EVENT_PROPAGATE;
            const [x] = event.get_coords();
            this.openMenu(x);
            return Clutter.EVENT_STOP;
        });
    }

    _extensionsApp() {
        const appSystem = Shell.AppSystem.get_default();
        return EXTENSIONS_APPS.map(id => appSystem.lookup_app(id)).find(app => app) ?? null;
    }

    // At the pointer's x, just above the bar (like the previews)
    openMenu(x) {
        this.previews.close();
        this._extensionsItem.visible = Boolean(this._extensionsApp());
        const [, barY] = this.bar.get_transformed_position();
        Main.layoutManager.setDummyCursorGeometry(x, barY - PREVIEW_GAP, 0, 0);
        this._menu.open(true);
    }

    // Radius and padding from the settings (the rest of the style comes from the theme)
    _syncShape() {
        const radius = this.settings.get_int('dock-radius');
        const padding = this.settings.get_int('dock-padding');
        // The same on every side: the launcher and the quick settings chip, round like the dock,
        // sit as close to its ends as to its top and bottom
        this.bar.set_style(`border-radius: ${radius}px; padding: ${padding}px;`);
    }

    // ----- Quick settings in the dock (idea taken from Dash to Panel) -----
    // The quick settings button leaves the right island for the right of the dock, and the
    // workspace indicator (Activities button) takes its place. Each element remembers where it
    // came from to go back there exactly.

    // Always in the dock (like ChromeOS): given back to the bar when the dock goes
    _syncQuickSettings() {
        if (!this._qsMoved)
            this._moveQuickSettings();
        this._reposition();
    }

    _moveQuickSettings() {
        const qs = Main.panel.statusArea.quickSettings;
        if (!qs)
            return;
        const act = Main.panel.statusArea.activities;
        const where = actor => {
            const parent = actor.get_parent();
            return {parent, index: parent ? parent.get_children().indexOf(actor) : -1};
        };
        const moved = {qs: where(qs.container)};
        moved.qs.parent?.remove_child(qs.container);
        this._status.add_child(qs.container);
        // The notifications' bell before them, the two as one pill cut in two
        this._bell = new NotificationsButton();
        this._status.insert_child_below(this._bell.container, qs.container);
        this._bell.menu.connectObject('open-state-changed', (_menu, open) => {
            if (open)
                this._placeQuickSettingsMenu(this._bell);
            this.updateVisibility();
        }, 'menu-closed', () => this.updateVisibility(), this);
        moved.styles = {button: qs.get_style(), child: qs.get_first_child()?.get_style() ?? null};

        // The bubble opens above the dock, centered on the button
        const boxPointer = qs.menu._boxPointer;
        moved.arrow = {side: boxPointer._userArrowSide, menuSide: qs.menu._arrowSide,
            alignment: qs.menu._arrowAlignment, style: boxPointer.get_style()};
        boxPointer._userArrowSide = St.Side.BOTTOM;
        qs.menu._arrowSide = St.Side.BOTTOM;
        qs.menu._arrowAlignment = 0.5;
        qs.menu.connectObject('open-state-changed', (_menu, open) => {
            if (open)
                this._placeQuickSettingsMenu(qs);
            this.updateVisibility();
        }, 'menu-closed', () => this.updateVisibility(), this);

        // The workspace indicator stays on the left of the bar, where GNOME puts it. ArcMenu can
        // hide it ("Activities button"): with the quick settings in the dock we want it visible.
        if (act) {
            moved.act = {visible: act.visible};
            act.visible = true;
            act.connectObject('notify::visible', () => {
                if (!act.visible)
                    act.visible = true;
            }, this);
        }

        // Super+S, Super+V: GNOME does not open the menu of a hidden button; bring the dock back first.
        // Super+V (the clock menu for GNOME) opens the bell: the notifications are there.
        Main.panel._toggleMenu = indicator => {
            if ((indicator === qs || indicator === this._bell) && !indicator.mapped)
                this._revealNow();
            Object.getPrototypeOf(Main.panel)._toggleMenu.call(Main.panel, indicator);
        };
        Main.panel.toggleCalendar = () => Main.panel._toggleMenu(this._bell);
        Main.panel.closeCalendar = () => this._bell.menu.close();
        this._qsMoved = moved;
        this._sizeQuickSettings();
    }

    // The chips follow the dock size: as tall as an icon tile, icons and text scaled
    // (base: 14.5 px text for 48 px icons). A button takes the height of its child,
    // hence the height on the child. The bell and the quick settings make one pill cut in two
    // (M3 split button, like the weather and the clock in the top bar): round outer ends, small
    // inner corners, set here from the height (St scales all the corners down when one is
    // larger than half the height).
    _sizeQuickSettings() {
        const qs = Main.panel.statusArea.quickSettings;
        if (!this._qsMoved || !qs)
            return;
        const tile = this.iconSize + 2 * this.iconPadding;
        const font = Math.round(14.5 * tile / 60 * 10) / 10;
        const end = Math.floor(tile / 2);
        // Side padding: just enough to clear the rounded ends (the icons have 3 px of margin too)
        const chip = `font-size: ${font}px; -natural-hpadding: ${Math.round(tile * 0.12)}px; ` +
            `-minimum-hpadding: ${Math.round(tile * 0.08)}px;`;
        qs.set_style(`${chip} border-radius: ${CUT_CORNER}px ${end}px ${end}px ${CUT_CORNER}px;`);
        qs.get_first_child()?.set_style(`height: ${tile}px;`);
        // The bell: wider, room around it on its own
        this._bell?.set_style(`font-size: ${font}px; -natural-hpadding: ${Math.round(tile * 0.24)}px; ` +
            `-minimum-hpadding: ${Math.round(tile * 0.16)}px; ` +
            `border-radius: ${end}px ${CUT_CORNER}px ${CUT_CORNER}px ${end}px;`);
        this._bell?.get_first_child()?.set_style(`height: ${tile}px;`);
    }

    // GNOME puts the bubble right above the button, so over the top of the dock: move it away
    // (-boxpointer-gap) so that it starts above the bar, like the previews
    _placeQuickSettingsMenu(qs) {
        const [, buttonY] = qs.get_transformed_position();
        const [, barY] = this.bar.get_transformed_position();
        const gap = Math.max(0, Math.round(buttonY - barY)) + PREVIEW_GAP;
        qs.menu._boxPointer.set_style(`-boxpointer-gap: ${gap}px;`);
    }

    _restoreQuickSettings() {
        const moved = this._qsMoved;
        this._qsMoved = null;
        delete Main.panel._toggleMenu;
        delete Main.panel.toggleCalendar;
        delete Main.panel.closeCalendar;
        this._bell?.menu.disconnectObject(this);
        this._bell?.destroy();
        this._bell = null;
        const qs = Main.panel.statusArea.quickSettings;
        const act = Main.panel.statusArea.activities;
        if (!qs)
            return;
        qs.menu.disconnectObject(this);
        qs.menu._boxPointer._userArrowSide = moved.arrow.side;
        qs.menu._arrowSide = moved.arrow.menuSide;
        qs.menu._arrowAlignment = moved.arrow.alignment;
        qs.menu._boxPointer.set_style(moved.arrow.style);
        qs.set_style(moved.styles.button);
        qs.get_first_child()?.set_style(moved.styles.child);
        act?.disconnectObject(this);

        // Locked screen: GNOME already arranged its bar for this mode and rebuilds it on
        // unlock; leave it alone (like Dash to Panel)
        const putBack = (actor, origin) => {
            if (!origin?.parent || Main.sessionMode.isLocked)
                return;
            actor.get_parent()?.remove_child(actor);
            origin.parent.insert_child_at_index(actor,
                Math.min(Math.max(origin.index, 0), origin.parent.get_n_children()));
        };
        if (act && moved.act)
            act.visible = moved.act.visible;
        if (qs.container.get_parent() === this._status)
            putBack(qs.container, moved.qs);
        // If the origin is missing (or the screen is locked), the button must not leave with the dock
        if (qs.container.get_parent() === this._status) {
            this._status.remove_child(qs.container);
            Main.panel._rightBox.add_child(qs.container);
        }
    }

    // Brings the dock back immediately, without animation (before opening a menu)
    _revealNow() {
        if (this._hideTimeoutId) {
            GLib.source_remove(this._hideTimeoutId);
            this._hideTimeoutId = 0;
        }
        this._shown = true;
        this.bar.remove_all_transitions();
        this.bar.translation_y = 0;
        this.bar.opacity = 255;
        this.actor.show();
    }

    get iconSize() {
        return this.settings.get_int('dock-icon-size');
    }

    // The apps' icon size and the space around them (always the set ones: too many apps scroll)
    get appIconSize() {
        return this.iconSize;
    }

    get appIconPadding() {
        return this.iconPadding;
    }

    _queueFit() {
        if (this._fitLaterId || this._destroyed)
            return;
        this._fitLaterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._fitLaterId = 0;
            this._fit();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Too many apps for the room between the launcher and the quick settings (kept the same on
    // both sides: the apps stay centered): the row takes all the room from the launcher (or
    // ArcMenu's button) to the quick settings and scrolls (_followPointer) rather than going under them
    _fit() {
        // Run before the new layout (icons just added): the bar's width does not change with them,
        // its last one is used; the launcher, the quick settings and the apps are measured
        if (this.bar.width <= 0)
            return;
        const content = this.bar.get_theme_node().get_content_box(this.bar.get_allocation_box());
        const sides = this.bar.get_children().filter(child => child !== this._scroll && child.visible);
        const width = children => Math.max(0, ...children.map(child => child.get_preferred_width(-1)[1]));
        const left = width(sides.filter(child => child.x_align !== Clutter.ActorAlign.END));
        const right = width(sides.filter(child => child.x_align === Clutter.ActorAlign.END));
        const centered = Math.floor(content.get_width() - 2 * (Math.max(left, right) + SIDE_GAP));
        const overflow = this._box.get_preferred_width(-1)[1] > centered;
        this._scroll.width = overflow ? Math.floor(content.get_width() - left - right - 2 * SIDE_GAP) : -1;
        this._scroll.x_align = overflow ? Clutter.ActorAlign.START : Clutter.ActorAlign.CENTER;
        // (moved, not given a margin: St puts the stylesheet's margins back on each style change)
        this._scroll.translation_x = overflow ? left + SIDE_GAP : 0;
        if (!overflow) {
            this._followPointer(null);
            this._scroll.hadjustment.value = 0;
        }
    }

    // The row scrolls only with the pointer near one of its ends (within EDGE_ZONE apps' width of it),
    // the faster the closer, toward that end; elsewhere it stays put. null: the pointer left
    _followPointer(stageX) {
        this._edgeX = stageX;
        const adjustment = this._scroll.hadjustment;
        if (stageX !== null && this._scroll.natural_width_set && adjustment.upper - adjustment.page_size > 0 &&
            this._edgeTarget() !== 0 && !this._edgeTimeline.is_playing()) {
            this._edgeTime = GLib.get_monotonic_time();
            this._edgeTimeline.start();
        }
    }

    // -1 to 1: the speed wanted, as a share of EDGE_SPEED (eased in: slow where the zone starts)
    _edgeTarget() {
        if (this._edgeX === null || !this._scroll.natural_width_set)
            return 0;
        const [x] = this._scroll.get_transformed_position();
        const width = this._scroll.width;
        const zone = Math.min(width / 4, EDGE_ZONE * (this.appIconSize + 2 * this.appIconPadding));
        const depth = Math.max(0, x + zone - this._edgeX) - Math.max(0, this._edgeX - (x + width - zone));
        const share = Math.min(Math.abs(depth) / zone, 1);
        return Math.sign(depth) * -share * share;
    }

    _edgeStep() {
        const now = GLib.get_monotonic_time();
        const dt = Math.min((now - this._edgeTime) / 1e6, 0.1);
        this._edgeTime = now;
        const adjustment = this._scroll.hadjustment;
        const range = adjustment.upper - adjustment.page_size;
        const target = this._edgeTarget() * EDGE_SPEED;
        this._edgeSpeed += (target - this._edgeSpeed) * Math.min(1, dt * EDGE_EASE);
        const value = Math.min(Math.max(adjustment.value + this._edgeSpeed * dt, 0), range);
        adjustment.value = value;
        // Stopped: no speed left wanted nor kept, or an end reached
        const stuck = (value <= 0 && this._edgeSpeed < 0) || (value >= range && this._edgeSpeed > 0);
        if (stuck || (target === 0 && Math.abs(this._edgeSpeed) < 5) || range <= 0) {
            this._edgeSpeed = 0;
            this._edgeTimeline.stop();
        }
    }

    get iconPadding() {
        return this.settings.get_int('dock-icon-padding');
    }

    icons() {
        return [...this._icons.values()];
    }

    _onItemDragBegin() {
        this._dragging = true;
        this.previews.close();
        DND.addDragMonitor(this._dragMonitor);
        this.updateVisibility();
    }

    _onItemDragEnd() {
        this._dragging = false;
        DND.removeDragMonitor(this._dragMonitor);
        this._clearPlaceholder();
        this.updateVisibility();
    }

    // ----- Visibility: overview, fullscreen, auto-hide -----

    // Without auto-hide the dock reserves its space (maximized windows stop above it);
    // with it, it goes over the windows and the bottom strip brings it back.
    _applyAutohide() {
        const mode = this.settings.get_string('dock-autohide');
        const struts = mode === 'never';
        if (this._autohide !== null && struts === (this._autohide === 'never')) {
            this._autohide = mode;
            this.updateVisibility();
            return;
        }
        if (this._autohide !== null) {
            Main.layoutManager.removeChrome(this.actor);
            if (this._revealZone.get_parent())
                Main.layoutManager.removeChrome(this._revealZone);
        }
        this._autohide = mode;
        Main.layoutManager.addChrome(this.actor, {affectsStruts: struts});
        if (!struts)
            Main.layoutManager.addChrome(this._revealZone);
        // Measure the dock once on the stage (off the stage, St has no style to give it)
        this._syncOverviewSpace();
        this._reposition();
        this.updateVisibility();
    }

    // Dock visible in the overview without reserved space (auto-hide): the overview
    // would extend to the bottom, under the dock. So we give our height to GNOME's dash,
    // hidden but still counted in its layout. With the reserved space, nothing to do.
    _syncOverviewSpace() {
        if (!this.actor)
            return;
        const reserve = this.settings.get_boolean('dock-show-in-overview') && this._autohide !== 'never';
        Main.overview.dash.set_height(reserve ? Math.max(this.actor.height, 1) : 0);
    }

    // While the dock is in use it stays: pointer over it, menu open, previews, dragging. A menu of
    // the dock that is closing counts until it is gone: it would follow the dock going down.
    _qsMenuOpen() {
        const shown = menu => Boolean(menu && (menu.isOpen || menu._boxPointer?.visible));
        return Boolean(this._qsMoved && (shown(Main.panel.statusArea.quickSettings?.menu) || shown(this._bell?.menu)));
    }

    // A window was minimized: the hidden dock shows a moment, where the window went
    _peek() {
        if (this._peekId)
            GLib.source_remove(this._peekId);
        this._peekId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PEEK_TIME, () => {
            this._peekId = 0;
            this.updateVisibility();
            return GLib.SOURCE_REMOVE;
        });
        this.updateVisibility();
    }

    _inUse() {
        return Boolean(this._peekId) || this.actor.hover || this._revealZone.hover || this._dragging || this._qsMenuOpen() ||
            this.previews.actor.visible || this._menu.isOpen || this.icons().some(icon => icon._menu?.isOpen) ||
            Boolean(this._arc?.button.arcMenu?.isOpen || this._arc?.button.arcMenuContextMenu?.isOpen);
    }

    updateVisibility() {
        if (!this.actor)
            return;
        const primary = Main.layoutManager.primaryIndex;
        const fullscreen = primary >= 0 && global.display.get_monitor_in_fullscreen(primary);
        let show;
        if (this._inOverview)
            show = this.settings.get_boolean('dock-show-in-overview') || this._qsMenuOpen();
        else if (fullscreen)
            show = false;
        else if (this._autohide === 'always')
            show = this._inUse();
        else if (this._autohide === 'intellihide')
            show = !this._overlap || this._inUse();
        else
            show = true;

        if (this._hideTimeoutId) {
            GLib.source_remove(this._hideTimeoutId);
            this._hideTimeoutId = 0;
        }
        // Auto-hide waits a bit (time to come back to the dock);
        // the overview and fullscreen hide it immediately.
        const autohiding = !show && !this._inOverview && !fullscreen;
        if (!show && autohiding && this._shown) {
            this._hideTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HIDE_DELAY, () => {
                this._hideTimeoutId = 0;
                this._slide(false);
                return GLib.SOURCE_REMOVE;
            });
            return;
        }
        this._slide(show);
    }

    // The dock slides down while fading, then the container is hidden: it no longer catches
    // the pointer, but keeps its reserved space (GNOME computes it even when hidden).
    _slide(show) {
        if (show === this._shown && (show ? this.actor.visible : !this.actor.visible))
            return;
        this._shown = show;
        if (!show)
            this.previews.close();
        const offset = this.actor.height || 80;
        this.bar.remove_all_transitions();
        if (show) {
            this.actor.show();
            this.bar.ease({
                translation_y: 0,
                opacity: 255,
                duration: SLIDE_TIME,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        } else {
            this.bar.ease({
                translation_y: offset,
                opacity: 0,
                duration: SLIDE_TIME,
                mode: Clutter.AnimationMode.EASE_IN_QUAD,
                onStopped: finished => {
                    if (finished && !this._shown)
                        this.actor.hide();
                },
            });
        }
    }

    // "Intelligent" hiding: does a window of the active workspace overlap the dock? Any window, or
    // only the focused one (setting dock-intellihide-windows)
    _watchWindow(win) {
        if (!win || this._windowSignals.has(win))
            return;
        const ids = [
            win.connect('position-changed', () => this._queueOverlap()),
            win.connect('size-changed', () => this._queueOverlap()),
            win.connect('notify::minimized', () => this._queueOverlap()),
            win.connect('workspace-changed', () => {
                this._queueOverlap();
                this._queueWorkspaceSync();
            }),
            win.connect('notify::skip-taskbar', () => this._queueWorkspaceSync()),
            win.connect('unmanaged', () => {
                this._unwatchWindow(win);
                this._queueOverlap();
                this._queueWorkspaceSync();
            }),
        ];
        this._windowSignals.set(win, ids);
        this._queueOverlap();
    }

    _unwatchWindow(win) {
        for (const id of this._windowSignals.get(win) ?? [])
            win.disconnect(id);
        this._windowSignals.delete(win);
    }

    _queueOverlap() {
        if (this._overlapLaterId)
            return;
        this._overlapLaterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._overlapLaterId = 0;
            this._updateOverlap();
            return GLib.SOURCE_REMOVE;
        });
    }

    _updateOverlap() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this.actor)
            return;
        const height = this.actor.height;
        const top = monitor.y + monitor.height - height;
        const ws = global.workspace_manager.get_active_workspace();
        const focused = this.settings.get_string('dock-intellihide-windows') === 'focused';
        const focus = global.display.focus_window;
        const overlap = ws.list_windows().some(win => {
            if (focused && win !== focus)
                return false;
            if (win.minimized || !win.showing_on_its_workspace() ||
                win.get_monitor() !== Main.layoutManager.primaryIndex)
                return false;
            const type = win.get_window_type();
            if (type === Meta.WindowType.DESKTOP || type === Meta.WindowType.DOCK)
                return false;
            const rect = win.get_frame_rect();
            return rect.y + rect.height > top &&
                rect.x < monitor.x + monitor.width && rect.x + rect.width > monitor.x;
        });
        if (overlap !== this._overlap) {
            this._overlap = overlap;
            this.updateVisibility();
        }
    }

    // The pointer left the dock: close the slot and put the icon back in its place
    _onDragMotion(event) {
        if (this._placeholder && !this.bar.contains(event.targetActor))
            this._clearPlaceholder();
        return DND.DragMotionResult.CONTINUE;
    }

    _clearPlaceholder() {
        if (this._placeholder)
            this._queueFit();
        this._placeholder?.destroy();
        this._placeholder = null;
        this._dropPos = -1;
        this._followPointer(null);
        if (this._dragSource && !this._dragSource._destroyed)
            this._dragSource.show();
        this._dragSource = null;
    }

    _canPin(app) {
        return app && !app.is_window_backed() && global.settings.is_writable('favorite-apps');
    }

    handleDragOver(source, _actor, x, _y, _time) {
        const app = source?.app;
        if (!this._canPin(app))
            return DND.DragMotionResult.NO_DROP;

        // The dragged icon, if it comes from the dock, leaves its place to the empty slot
        const ownIcon = this._icons.get(app.get_id());
        if (ownIcon && ownIcon === source && this._dragSource !== source) {
            this._dragSource = source;
            source.hide();
        }

        // Position among the favorites (without the dragged app): number of favorites whose center
        // is left of the pointer. Running apps that are not pinned stay after them.
        const favorites = AppFavorites.getAppFavorites().getFavorites().filter(a => a !== app);
        const favIcons = favorites.map(a => this._icons.get(a.get_id())).filter(Boolean);
        const [barX] = this.bar.get_transformed_position();
        const pointerX = barX + x;
        // Too many apps: the row scrolls under the dragged icon too
        this._followPointer(pointerX);
        let pos = 0;
        for (const icon of favIcons) {
            const [iconX] = icon.get_transformed_position();
            if (iconX + icon.width / 2 < pointerX)
                pos++;
        }

        if (pos !== this._dropPos || !this._placeholder) {
            this._dropPos = pos;
            const animate = !this._placeholder;
            if (!this._placeholder) {
                const size = this.appIconSize + 2 * this.appIconPadding;
                this._placeholder = new St.Widget({
                    style_class: 'material-dock-placeholder',
                    width: size,
                    height: size,
                });
                this._box.add_child(this._placeholder);
                this._queueFit();
            }
            // Before the next favorite, otherwise before the first unpinned app
            const after = favIcons[pos] ?? this._box.get_children().find(c =>
                c !== this._placeholder && c.visible && !c._leaving && !favorites.includes(c.app));
            this._box.remove_child(this._placeholder);
            const index = after ? this._box.get_children().indexOf(after) : this._box.get_n_children();
            this._box.insert_child_at_index(this._placeholder, index);
            if (animate) {
                this._placeholder.scale_x = 0;
                this._placeholder.ease({scale_x: 1, duration: 150, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            }
        }
        return ownIcon && AppFavorites.getAppFavorites().isFavorite(app.get_id())
            ? DND.DragMotionResult.MOVE_DROP
            : DND.DragMotionResult.COPY_DROP;
    }

    acceptDrop(source, _actor, _x, _y, _time) {
        const app = source?.app;
        if (!this._canPin(app) || this._dropPos < 0)
            return false;
        const id = app.get_id();
        const pos = this._dropPos;
        const appFavorites = AppFavorites.getAppFavorites();
        this._clearPlaceholder();
        global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            if (appFavorites.isFavorite(id))
                appFavorites.moveFavoriteToPos(id, pos);
            else
                appFavorites.addFavoriteAtPos(id, pos);
            return GLib.SOURCE_REMOVE;
        });
        return true;
    }

    _redisplay() {
        // A drop slot would skew the positions; it comes back on the next motion
        if (this._placeholder) {
            this._placeholder.destroy();
            this._placeholder = null;
            this._dropPos = -1;
        }
        const favorites = AppFavorites.getAppFavorites().getFavorites();
        const apps = [...favorites];
        if (this.settings.get_boolean('dock-show-running')) {
            for (const app of Shell.AppSystem.get_default().get_running()) {
                if (!apps.includes(app) && (!this.isolated || windowsOf(app).length > 0))
                    apps.push(app);
            }
        }

        const ids = apps.map(app => app.get_id());
        for (const [id, icon] of this._icons) {
            if (!ids.includes(id)) {
                if (this.previews._icon === icon)
                    this.previews.close();
                this._icons.delete(id);
                this._leave(icon);
            }
        }
        // In order, each after the previous app (icons still leaving keep their place meanwhile)
        let previous = null;
        for (const app of apps) {
            let icon = this._icons.get(app.get_id());
            if (!icon) {
                icon = new DockIcon(app, this);
                this._icons.set(app.get_id(), icon);
                if (previous)
                    this._box.insert_child_above(icon, previous);
                else
                    this._box.insert_child_below(icon, null);
                if (this._populated)
                    this._arrive(icon);
            } else {
                let before = icon.get_previous_sibling();
                while (before?._leaving)
                    before = before.get_previous_sibling();
                if (before !== previous) {
                    if (previous)
                        this._box.set_child_above_sibling(icon, previous);
                    else
                        this._box.set_child_below_sibling(icon, null);
                }
            }
            previous = icon;
        }
        for (const icon of this._icons.values())
            icon._updateRunningStyle();
        this._populated = true;
        this._syncFocus();
        this.queueIconGeometry();
        this._queueFit();
    }

    // An app gone (closed, unpinned, not on this workspace): it shrinks to its center, fading out,
    // and the icons beside it close its room
    _leave(icon) {
        icon._destroyed = true;
        icon._menu?.close();
        if (!this._box.mapped || !icon.mapped || !St.Settings.get().enable_animations) {
            icon.destroy();
            return;
        }
        icon._leaving = true;
        icon.reactive = false;
        icon.remove_all_transitions();
        icon.set_pivot_point(0.5, 0.5);
        icon.width = icon.width;
        let disposed = false;
        icon.connect('destroy', () => (disposed = true));
        icon.ease({
            width: 0,
            opacity: 0,
            scale_x: ARRIVE_SCALE,
            scale_y: ARRIVE_SCALE,
            duration: LEAVE_TIME,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onStopped: () => {
                if (!disposed)
                    icon.destroy();
            },
        });
    }

    // A new app (opened, pinned, its workspace shown): its room opens, the icons beside it slide
    // apart, and it grows in from its center
    _arrive(icon) {
        if (!this._box.mapped || !St.Settings.get().enable_animations)
            return;
        const [, width] = icon.get_preferred_width(-1);
        icon.set_pivot_point(0.5, 0.5);
        icon.set({width: 0, opacity: 0, scale_x: ARRIVE_SCALE, scale_y: ARRIVE_SCALE});
        icon.ease({
            width,
            opacity: 255,
            scale_x: 1,
            scale_y: 1,
            duration: ARRIVE_TIME,
            mode: Clutter.AnimationMode.EASE_OUT_QUINT,
            onStopped: () => {
                if (icon._destroyed)
                    return;
                // Its own width again (the icons may have been resized meanwhile)
                icon.set({width: -1, opacity: 255, scale_x: 1, scale_y: 1});
                this.queueIconGeometry();
            },
        });
    }

    get isolated() {
        return this.settings.get_boolean('dock-isolate-workspaces');
    }

    // Separate workspaces: the running apps and dots follow the workspace and its windows
    _queueWorkspaceSync() {
        if (!this.isolated || this._workspaceLaterId)
            return;
        this._workspaceLaterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._workspaceLaterId = 0;
            this._redisplay();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Position of each window's icon (Mutter icon geometry): minimizing dives into it.
    // Used by GNOME's animation and by Compiz alike magic lamp, as with Dash to Dock.
    // Computed with the dock shown (without the auto-hide translation).
    queueIconGeometry() {
        if (this._geometryLaterId)
            return;
        this._geometryLaterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._geometryLaterId = 0;
            this._syncIconGeometry();
            return GLib.SOURCE_REMOVE;
        });
    }

    _syncIconGeometry() {
        for (const icon of this._icons.values()) {
            if (!icon.get_stage())
                continue;
            const [x, y] = icon.get_transformed_position();
            const [width, height] = icon.get_transformed_size();
            const rect = new Mtk.Rectangle({
                x: Math.round(x),
                y: Math.round(y - this.bar.translation_y),
                width: Math.round(width),
                height: Math.round(height),
            });
            for (const win of icon.app.get_windows())
                win.set_icon_geometry(rect);
        }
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

    // The launcher is as big as an app icon (icon and its padding), the ring in proportion
    _sizeLauncher(face, ring) {
        const size = this.iconSize + 2 * this.iconPadding;
        const ringSize = Math.round(size * 0.35);
        face.set_style(`width: ${size}px; height: ${size}px;`);
        ring.set_style(`width: ${ringSize}px; height: ${ringSize}px;`);
    }

    _syncLauncherSize() {
        this._sizeLauncher(this._launcher, this._launcher.child);
        if (this._arc)
            this._sizeLauncher(this._arc.face, this._arc.face.child);
    }

    // ArcMenu: its own panel button (hidden by its "None" appearance) moves into the dock in place of
    // the launcher and takes its look; ArcMenu then opens, closes and places its menu above it.
    // Checked again whenever ArcMenu is enabled, disabled or changes a setting (it may rebuild its
    // button or put it back in the top bar).
    _queueArcMenuSync() {
        if (this._arcSyncId)
            return;
        this._arcSyncId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._arcSyncId = 0;
            this._syncArcMenu();
            return GLib.SOURCE_REMOVE;
        });
    }

    _syncArcMenu() {
        if (!this.actor)
            return;
        const extension = Main.extensionManager.lookup(ARCMENU_UUID);
        const active = extension?.state === ExtensionState.ACTIVE;
        const settings = active ? extension.stateObj?.settings ?? null : null;
        if (settings !== this._arcSettings) {
            this._arcSettings?.disconnectObject(this);
            this._arcSettings = settings;
            settings?.connectObject('changed', (_settings, key) => {
                // The settings about its button: applied again after ArcMenu's own handler
                if (!ARCMENU_BUTTON_KEYS.some(prefix => key.startsWith(prefix)))
                    return;
                this._releaseArcMenu();
                this._queueArcMenuSync();
            }, this);
        }
        const button = active ? Main.panel.statusArea.ArcMenu ?? null : null;
        if (this._arc && (this._arc.button !== button || button.container.get_parent() !== this.bar))
            this._releaseArcMenu();
        if (!this._arc && button?.arcMenu && button.menuButtonWidget)
            this._adoptArcMenu(button);
    }

    _adoptArcMenu(button) {
        const {container, menuButtonWidget: widget} = button;
        const parent = container.get_parent();
        const ring = new St.Widget({
            style_class: 'material-dock-launcher-ring',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const face = new St.Bin({style_class: 'material-dock-launcher-face', child: ring});
        this._sizeLauncher(face, ring);
        this._arc = {
            button, parent, face,
            index: parent ? parent.get_children().indexOf(container) : -1,
            width: container.natural_width_set ? container.width : -1,
            height: container.natural_height_set ? container.height : -1,
            align: [container.x_expand, container.x_align, container.y_align],
            widgetVisible: widget.visible,
            panelButton: button.has_style_class_name('panel-button'),
        };
        // The button draws its first child only: the ring goes first, ArcMenu's icon is hidden
        widget.hide();
        button.insert_child_at_index(face, 0);
        button.remove_style_class_name('panel-button');
        button.add_style_class_name('material-dock-launcher');
        // Its menu is a top bar menu, with the bar's bottom margin: brought closer to the dock
        button.arcMenu.actor.add_style_class_name('material-dock-arcmenu');
        parent?.remove_child(container);
        container.set_size(-1, -1);
        container.set({
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.bar.add_child(container);
        this._launcher.hide();

        const sync = () => {
            const open = button.arcMenu.isOpen;
            if (open)
                button.add_style_pseudo_class('checked');
            else
                button.remove_style_pseudo_class('checked');
            this.updateVisibility();
        };
        button.arcMenu.connectObject('open-state-changed', sync, this);
        // Super (ArcMenu's shortcut) with the dock hidden: the menu was placed above the hidden
        // button, then the dock slid up over it. Bring the dock back first, as for Super+S.
        button.toggleMenu = () => {
            if (!button.arcMenu.isOpen)
                this._revealNow();
            Object.getPrototypeOf(button).toggleMenu.call(button);
        };
        button.arcMenuContextMenu?.connectObject('open-state-changed', () => this.updateVisibility(), this);
        container.connectObject('parent-set', () => this._queueArcMenuSync(), this);
        // ArcMenu disabled: its button goes with it, the launcher comes back
        button.connectObject('destroy', () => {
            this._arc = null;
            this._launcher?.show();
            this.updateVisibility();
        }, this);
        sync();
    }

    // Gives ArcMenu its button back as it was (in the top bar, if it is still in the dock)
    _releaseArcMenu() {
        const arc = this._arc;
        if (!arc)
            return;
        this._arc = null;
        const {button, face} = arc;
        const {container} = button;
        button.disconnectObject(this);
        delete button.toggleMenu; // back to ArcMenu's (prototype)
        button.arcMenu?.disconnectObject(this);
        button.arcMenuContextMenu?.disconnectObject(this);
        container.disconnectObject(this);

        face.destroy();
        button.menuButtonWidget?.set({visible: arc.widgetVisible});
        button.remove_style_class_name('material-dock-launcher');
        button.remove_style_pseudo_class('checked');
        button.arcMenu?.actor.remove_style_class_name('material-dock-arcmenu');
        if (arc.panelButton)
            button.add_style_class_name('panel-button');
        if (container.get_parent() === this.bar) {
            this.bar.remove_child(container);
            if (arc.parent) {
                const index = Math.min(Math.max(arc.index, 0), arc.parent.get_n_children());
                arc.parent.insert_child_at_index(container, index);
            }
            const [xExpand, xAlign, yAlign] = arc.align;
            container.set({x_expand: xExpand, x_align: xAlign, y_align: yAlign});
            container.set_size(arc.width, arc.height);
        }
        this._launcher?.show();
    }

    // Compiz alike magic lamp aims at the bottom edge of the screen (meant for a dock attached to
    // the edge): with our floating dock, the window kept going behind it down to the edge. Its effect
    // was just added to the window (its handler runs after ours): move its finish line to the
    // middle of the icon. In the effect, the finish line is at "icon screen height − icon.height",
    // counted from the top of the WINDOW's screen: with two screens, a window on the other one
    // (the dock is on the main screen only) must also travel down to the dock, not stop that far
    // inside its own screen.
    _queueLampTarget(actor, effectName) {
        global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._setLampTarget(actor, effectName);
            return GLib.SOURCE_REMOVE;
        });
    }

    _setLampTarget(actor, effectName) {
        const effect = actor?.get_effect?.(effectName);
        const win = actor?.meta_window;
        if (!effect?.initialized || effect.iconPosition !== St.Side.BOTTOM || !effect.icon || !effect.iconMonitor || !win)
            return;
        const [ok, rect] = win.get_icon_geometry();
        if (!ok)
            return;
        const target = rect.y + rect.height / 2 - (effect.monitor?.y ?? effect.iconMonitor.y);
        if (target > 0)
            effect.icon.height = Math.round(effect.iconMonitor.height - target);
    }

    // GNOME places the OSD (volume, brightness…) and the workspace switcher 4em above the bottom of
    // the screen, ignoring the dock: lift them above it. With a translation, not the style:
    // Blur my Shell writes its radius into the inline style of these windows.
    _popupParts(actor) {
        if (actor._hbox?.has_style_class_name?.('osd-window'))
            return [[actor, actor._hbox]];
        return actor.get_children().filter(c => c._list?.has_style_class_name?.('workspace-switcher'))
            .map(c => [c, c._list]);
    }

    _liftPopup(actor, restore = false) {
        for (const [part, box] of this._popupParts(actor)) {
            const margin = box.get_theme_node().get_margin(St.Side.BOTTOM);
            part.translation_y = restore ? 0 : -Math.max(0, Math.round(this.actor.height + 12 - margin));
        }
    }

    _liftPopups(restore = false) {
        for (const actor of Main.uiGroup.get_children())
            this._liftPopup(actor, restore);
    }

    _reposition() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        this.actor.set_width(monitor.width);
        const [, height] = this.actor.get_preferred_height(monitor.width);
        this.actor.set_position(monitor.x, monitor.y + monitor.height - height);
        this._revealZone.set_width(monitor.width);
        this._revealZone.set_position(monitor.x, monitor.y + monitor.height - 1);
        this._queueOverlap();
    }

    destroy() {
        // First give the quick settings and ArcMenu's button back to the bar: they would leave with the dock
        if (this._qsMoved)
            this._restoreQuickSettings();
        if (this._arcSyncId)
            GLib.source_remove(this._arcSyncId);
        Main.extensionManager.disconnectObject(this);
        this._arcSettings?.disconnectObject(this);
        this._arcSettings = null;
        this._releaseArcMenu();
        DND.removeDragMonitor(this._dragMonitor);
        this._clearPlaceholder();
        this._edgeTimeline.stop();
        this._destroyed = true;
        if (this._fitLaterId)
            global.compositor.get_laters().remove(this._fitLaterId);
        this._fitLaterId = 0;
        if (this._hideTimeoutId)
            GLib.source_remove(this._hideTimeoutId);
        if (this._peekId)
            GLib.source_remove(this._peekId);
        this._peekId = 0;
        if (this._overlapLaterId)
            global.compositor.get_laters().remove(this._overlapLaterId);
        if (this._geometryLaterId)
            global.compositor.get_laters().remove(this._geometryLaterId);
        if (this._workspaceLaterId)
            global.compositor.get_laters().remove(this._workspaceLaterId);
        for (const actor of global.get_window_actors())
            actor.meta_window.set_icon_geometry(null);
        for (const win of [...this._windowSignals.keys()])
            this._unwatchWindow(win);
        this.settings.disconnectObject(this);
        global.display.disconnectObject(this);
        Shell.AppSystem.get_default().disconnectObject(this);
        AppFavorites.getAppFavorites().disconnectObject(this);
        Shell.WindowTracker.get_default().disconnectObject(this);
        global.workspace_manager.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        Main.overview.disconnectObject(this);
        Main.overview.dash.showAppsButton.disconnectObject(this);
        Main.uiGroup.disconnectObject(this);
        global.window_manager.disconnectObject(this);
        this._liftPopups(true);

        this.previews.destroy();
        this._menu.destroy();
        Main.layoutManager.removeChrome(this.actor);
        if (this._revealZone.get_parent())
            Main.layoutManager.removeChrome(this._revealZone);
        this._revealZone.destroy();
        this.actor.destroy();
        this.actor = null;
        this._icons.clear();

        Main.overview.dash.set_height(-1);
        Main.overview.dash.show();
    }
}
