// Material GNOME: notifications in the dock, like the ChromeOS shelf. A bell, with the number of
// notifications when there are some, joined to the quick settings chip as one pill cut in two
// (dock.js sizes both). Its menu holds GNOME's notification list, taken out of the clock menu
// (which keeps the calendar) and given back when the dock goes; Super+V opens it. The dot GNOME
// puts next to the clock for unseen notifications is hidden meanwhile: the bell says it.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

// Our bells (icons/): the icon themes have no common bell (some show a speech bubble)
const ICONS = GLib.build_filenamev([GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]), 'icons']);
const icon = name => new Gio.FileIcon({file: Gio.File.new_for_path(GLib.build_filenamev([ICONS, name]))});
const BELL = icon('material-notifications-symbolic.svg');
const BELL_OFF = icon('material-notifications-off-symbolic.svg');

export const NotificationsButton = GObject.registerClass(
class MaterialNotificationsButton extends PanelMenu.Button {
    _init() {
        super._init(0.5, _('Notifications'), true);
        this.add_style_class_name('material-notifications');
        // The menu opens above the dock (dock.js moves it clear of the bar)
        this.setMenu(new PopupMenu.PopupMenu(this, 0.5, St.Side.BOTTOM));
        this.menu.box.add_style_class_name('datemenu-popover');
        this.menu.box.add_style_class_name('material-notifications-popover');
        this.menu.actor.set_keynav_flags(St.KeynavFlags.NONE);
        Main.panel.menuManager.addMenu(this.menu);
        // Like the clock menu: no banner over the list while it is open
        this.menu.connect('open-state-changed', (_menu, open) => {
            Main.messageTray.bannerBlocked = open;
        });

        const box = new St.BoxLayout({style_class: 'material-notifications-box', y_align: Clutter.ActorAlign.CENTER});
        this._icon = new St.Icon({style_class: 'system-status-icon', gicon: BELL});
        this._count = new St.Label({style_class: 'material-notifications-count', y_align: Clutter.ActorAlign.CENTER, visible: false});
        box.add_child(this._icon);
        box.add_child(this._count);
        this.add_child(box);

        this._settings = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
        this._settings.connectObject('changed::show-banners', () => this._sync(), this);
        this._sources = new Set();
        Main.messageTray.connectObject(
            'source-added', (_tray, source) => this._addSource(source),
            'source-removed', (_tray, source) => {
                source.disconnectObject(this);
                this._sources.delete(source);
                this._sync();
            }, this);
        for (const source of Main.messageTray.getSources())
            this._addSource(source);

        this._takeList();
        this._sync();
    }

    _addSource(source) {
        if (this._sources.has(source))
            return;
        this._sources.add(source);
        source.connectObject('notify::count', () => this._sync(), this);
        this._sync();
    }

    // The number of notifications in the list; the bell crossed out in Do Not Disturb
    _sync() {
        let count = 0;
        for (const source of this._sources)
            count += source.count;
        this._count.text = count > 99 ? '99+' : String(count);
        this._count.visible = count > 0;
        this._icon.gicon = this._settings.get_boolean('show-banners') ? BELL : BELL_OFF;
    }

    // GNOME's list (first column of the clock menu) into our menu
    _takeList() {
        const dateMenu = Main.panel.statusArea.dateMenu;
        const list = dateMenu?._messageList;
        if (!list)
            return;
        const parent = list.get_parent();
        this._origin = {dateMenu, list, parent, index: parent ? parent.get_children().indexOf(list) : -1};
        parent?.remove_child(list);
        this.menu.box.add_child(list);
        list.setCaptureContainer?.(this.menu.actor);
        // GNOME hides Clear while the list is empty, but only from the first change (the binding is
        // not synced at creation): no Clear under "No Notifications" until then
        if (list._clearButton && list._placeholder)
            list._clearButton.visible = !list._placeholder.visible;

        // The clock's dot (and its twin on the other side, which keeps the clock centered)
        const dot = dateMenu._indicator;
        if (dot) {
            dot.visible = false;
            dot.connectObject('notify::visible', () => dot.visible && dot.hide(), this);
        }
    }

    _giveListBack() {
        const origin = this._origin;
        this._origin = null;
        if (!origin)
            return;
        const {dateMenu, list, parent, index} = origin;
        list.get_parent()?.remove_child(list);
        if (parent)
            parent.insert_child_at_index(list, Math.min(Math.max(index, 0), parent.get_n_children()));
        list.setCaptureContainer?.(dateMenu.menu.actor);
        const dot = dateMenu._indicator;
        if (dot) {
            dot.disconnectObject(this);
            dot._sync?.();
        }
    }

    destroy() {
        if (this.menu.isOpen)
            Main.messageTray.bannerBlocked = false;
        this._giveListBack();
        Main.messageTray.disconnectObject(this);
        for (const source of this._sources)
            source.disconnectObject(this);
        this._sources.clear();
        this._settings.disconnectObject(this);
        this._settings = null;
        Main.panel.menuManager.removeMenu(this.menu);
        super.destroy();
    }
});
