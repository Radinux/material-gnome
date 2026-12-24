// Material GNOME: the first time something is shown in a session, all of its first-time work (its
// style and layout, its text and icons drawn and uploaded, window thumbnails, the shaders and
// buffers of its blur, Blur my Shell's) lands on the first frames of its animation, which then
// stutters once per session (after each login or reboot). Done ahead instead, once the session has
// started and is quiet: each thing is drawn once, almost transparent (1/255: still painted, not
// seen) where it shows, one at a time. What: the top bar's popups (also those of chips that come
// later, as the media one), and what the other parts give (warmTargets(): the dock's previews and
// menu, the Alt+Tab deck and its blur, the tiling layout picker).

import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';

const START_DELAY = 2000; // ms after the session started (its own startup animation is over)
const STEP_DELAY = 150;   // ms between two things
const LATE_DELAY = 1000;  // ms after a chip came to the top bar (once it has opened)

// A popup menu drawn once where it opens. [show, hide]: show says whether it is drawn
export function popupTarget(menu) {
    const box = menu?._boxPointer;
    let shown = false;
    return [
        () => {
            if (!(box instanceof BoxPointer.BoxPointer) || menu.isOpen || box.visible || !menu.sourceActor?.mapped)
                return false;
            box.setPosition(menu.sourceActor, menu._arrowAlignment);
            box.remove_all_transitions();
            box.opacity = 1;
            box.scale_x = box.scale_y = 1;
            box.show();
            shown = true;
            return true;
        },
        () => {
            // Opened meanwhile: its own animation has taken it over
            if (!shown || menu.isOpen)
                return;
            box.hide();
            box.opacity = 0;
            shown = false;
        },
    ];
}

// Actors drawn once: prepare() puts them in place and returns them (nothing to draw: none),
// done(actors) puts them back (not called when prepare drew nothing)
export function actorTarget(prepare, done) {
    let shown = null;
    return [
        () => {
            const actors = prepare();
            if (!actors?.length)
                return false;
            shown = actors.map(actor => [actor, actor.opacity]);
            for (const [actor] of shown) {
                actor.opacity = 1;
                actor.show();
            }
            return true;
        },
        () => {
            if (!shown)
                return;
            const actors = shown;
            shown = null;
            for (const [actor, opacity] of actors)
                actor.opacity = opacity;
            done(actors.map(([actor]) => actor));
        },
    ];
}

export class MaterialWarmup {
    // parts: () => the parts of the extension, those with warmTargets() add theirs
    constructor(parts) {
        this._parts = parts;
        this._warmed = new WeakSet(); // the top bar's menus already drawn
        this._queue = [];
        this._timeoutId = 0;
        this._paintId = 0;
        this._current = null;
        this._started = false;
        const start = () => {
            this._started = true;
            this._queue.push(...this._panelTargets());
            for (const part of this._parts())
                this._queue.push(...part?.warmTargets?.() ?? []);
            this._schedule(START_DELAY);
        };
        if (Main.layoutManager._startingUp)
            Main.layoutManager.connectObject('startup-complete', start, this);
        else
            start();
        // A chip that comes later (media: when something plays)
        for (const box of [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox]) {
            box.connectObject('child-added', () => {
                if (this._started && !this._timeoutId && !this._current)
                    this._schedule(LATE_DELAY, true);
            }, this);
        }
    }

    get done() {
        return this._queue.length === 0 && !this._current && !this._timeoutId;
    }

    _panelTargets() {
        const targets = [];
        for (const indicator of Object.values(Main.panel.statusArea)) {
            const menu = indicator?.menu;
            if (!(menu?._boxPointer instanceof BoxPointer.BoxPointer) || this._warmed.has(menu))
                continue;
            const [show, hide] = popupTarget(menu);
            targets.push([() => {
                const drawn = show();
                if (drawn)
                    this._warmed.add(menu);
                return drawn;
            }, hide]);
        }
        return targets;
    }

    _schedule(delay, rescan = false) {
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_LOW, delay, () => {
            this._timeoutId = 0;
            if (rescan)
                this._queue.push(...this._panelTargets());
            this._next();
            return GLib.SOURCE_REMOVE;
        });
    }

    _next() {
        while (this._queue.length) {
            const [show, hide] = this._queue.shift();
            let drawn = false;
            try {
                drawn = show();
            } catch (e) {
                console.warn(`Material GNOME: warm-up: ${e.message}`);
            }
            if (!drawn)
                continue;
            this._current = hide;
            // Hidden again once it has been painted, then the next one a little later
            this._paintId = global.stage.connect('after-paint', () => {
                global.stage.disconnect(this._paintId);
                this._paintId = 0;
                this._finish();
                if (this._queue.length)
                    this._schedule(STEP_DELAY);
            });
            global.stage.queue_redraw();
            return;
        }
    }

    _finish() {
        const hide = this._current;
        this._current = null;
        try {
            hide?.();
        } catch (e) {
            console.warn(`Material GNOME: warm-up: ${e.message}`);
        }
    }

    destroy() {
        Main.layoutManager.disconnectObject(this);
        for (const box of [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox])
            box.disconnectObject(this);
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = 0;
        if (this._paintId)
            global.stage.disconnect(this._paintId);
        this._paintId = 0;
        this._finish();
        this._queue = [];
    }
}
