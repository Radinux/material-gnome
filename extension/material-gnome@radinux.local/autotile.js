// Auto-tiling (setting tiling-mode = 'auto'), in the spirit of Pop Shell: the normal windows of each
// workspace and monitor share it as a binary tree.
// - a new window splits the focused one (or the largest) in two, along its longer side;
// - a closed, minimized or moved away window gives its place back to its neighbor;
// - dragging a window onto another swaps them (onto an empty monitor: moves it there), dropped
//   elsewhere it goes back to its place;
// - resizing a window moves the split line it touches;
// - Super+arrows swap the window with its neighbor in that direction (with none above: maximize).
// Dialogs, fixed-size windows and windows on every workspace stay floating. Places are given with
// MaterialTiling.tile(), so gaps, animations and resizing together are the same as in floating mode.
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';


const MIN_RATIO = 0.15;
const SETTLE_TIME = 3000000; // µs: a new window that maximizes itself meanwhile (it remembered being maximized) is tiled
const IN_FLIGHT = 1000000;   // µs: a window just sent to its place may not be there yet
const MAX_RETRIES = 4;       // a window that keeps refusing its place (minimum size) is left alone after this many tries
const near = (a, b, tolerance = 0.01) => Math.abs(a - b) < tolerance;
const clampRatio = r => Math.min(Math.max(r, MIN_RATIO), 1 - MIN_RATIO);

// Tree: a leaf is {win}, a split is {a, b, vertical (side by side), ratio (share of a)}
function leaves(node, out = []) {
    if (node?.win)
        out.push(node);
    else if (node)
        leaves(node.b, leaves(node.a, out));
    return out;
}

function without(node, win) {
    if (!node || node.win)
        return node?.win === win ? null : node;
    const a = without(node.a, win);
    const b = without(node.b, win);
    if (!a || !b)
        return a ?? b;
    node.a = a;
    node.b = b;
    return node;
}

function splitAt(node, target, win, vertical) {
    if (node.win)
        return node.win === target ? {a: node, b: {win}, vertical, ratio: 0.5} : node;
    node.a = splitAt(node.a, target, win, vertical);
    node.b = splitAt(node.b, target, win, vertical);
    return node;
}

function halves(node, [x, y, w, h]) {
    const r = node.ratio;
    return node.vertical
        ? [[x, y, w * r, h], [x + w * r, y, w * (1 - r), h]]
        : [[x, y, w, h * r], [x, y + h * r, w, h * (1 - r)]];
}

// Zone of each window, in fractions of the work area
function layout(node, zone = [0, 0, 1, 1], out = new Map()) {
    if (!node)
        return out;
    if (node.win) {
        out.set(node.win, zone);
        return out;
    }
    const [za, zb] = halves(node, zone);
    layout(node.a, za, out);
    layout(node.b, zb, out);
    return out;
}

export class AutoTiler {
    constructor(tiling) {
        this._tiling = tiling;
        this._trees = new Map(); // workspace → Map(monitor → tree)
        this._watched = new Set();
        this._pending = new Set(); // created, not shown yet
        this._fresh = new Map();   // created since auto-tiling is on → when (it opens maximized: unmaximized)
        this._lastFocus = null;
        this._queueId = 0;
        this.dragging = null;
        this._owner = {};

        global.display.connectObject(
            'window-created', (display, win) => this._created(win),
            'window-entered-monitor', () => this.queue(),
            'notify::focus-window', () => {
                const win = global.display.focus_window;
                if (win && this._find(win))
                    this._lastFocus = win;
            },
            this._owner);
        global.workspace_manager.connectObject(
            'workspace-removed', () => this.queue(),
            'workspace-added', () => this.queue(),
            this._owner);
        // The windows there now, most recent first: it gets the largest place
        this._reconcile(global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null));
    }

    destroy() {
        if (this._queueId)
            GLib.source_remove(this._queueId);
        this._queueId = 0;
        if (this._recheckId)
            GLib.source_remove(this._recheckId);
        this._recheckId = 0;
        global.display.disconnectObject(this._owner);
        global.workspace_manager.disconnectObject(this._owner);
        for (const win of this._watched)
            win.disconnectObject(this._owner);
        this._watched.clear();
        this._pending.clear();
        this._fresh.clear();
        this._trees.clear();
    }

    // Placed once it is shown (before, it has no size of its own yet)
    _created(win) {
        this._pending.add(win);
        this._fresh.set(win, GLib.get_monotonic_time());
        this._watch(win);
        win.connectObject('shown', () => {
            this._pending.delete(win);
            this.queue();
        }, this._owner);
    }

    _watch(win) {
        if (this._watched.has(win))
            return;
        this._watched.add(win);
        win.connectObject(
            'unmanaged', () => {
                this._watched.delete(win);
                this._pending.delete(win);
                this._fresh.delete(win);
                if (this._lastFocus === win)
                    this._lastFocus = null;
                this.queue();
            },
            'notify::minimized', () => this.queue(),
            'workspace-changed', () => this.queue(),
            'notify::maximized-horizontally', () => {
                // Apps that remember they were maximized open maximized: tiled all the same
                if (this._isFresh(win) && win.get_maximize_flags())
                    win.unmaximize();
                this.queue();
            },
            'notify::fullscreen', () => this.queue(),
            // The app moved or resized itself (some set their own geometry, even seconds after
            // opening): back to its place. Not while the user drags or resizes windows.
            'size-changed', () => this._moved(win),
            'position-changed', () => this._moved(win),
            this._owner);
    }

    // Looked at again once the windows on their way had the time to get there
    _recheck() {
        if (this._recheckId)
            return;
        this._recheckId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, IN_FLIGHT / 1000, () => {
            this._recheckId = 0;
            this.queue();
            return GLib.SOURCE_REMOVE;
        });
    }

    _moved(win) {
        if (win !== this.dragging && !this._tiling.grabbing && this._find(win))
            this.queue();
    }

    _isFresh(win) {
        const since = this._fresh.get(win);
        if (since === undefined)
            return false;
        if (GLib.get_monotonic_time() - since < SETTLE_TIME)
            return true;
        this._fresh.delete(win);
        return false;
    }

    eligible(win) {
        if (!win || this._pending.has(win) || win.get_window_type() !== Meta.WindowType.NORMAL ||
            win.is_skip_taskbar() || win.minimized || win.is_on_all_workspaces() || !win.get_workspace() ||
            win.get_transient_for() || !win.get_compositor_private())
            return false;
        return Boolean(win.get_maximize_flags()) || win.is_fullscreen() || (win.allows_move() && win.allows_resize());
    }

    queue() {
        if (this._queueId)
            return;
        this._queueId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._queueId = 0;
            this._reconcile(global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null));
            return GLib.SOURCE_REMOVE;
        });
    }

    _tree(workspace, monitor) {
        return this._trees.get(workspace)?.get(monitor) ?? null;
    }

    _setTree(workspace, monitor, tree) {
        if (!this._trees.has(workspace))
            this._trees.set(workspace, new Map());
        if (tree)
            this._trees.get(workspace).set(monitor, tree);
        else
            this._trees.get(workspace).delete(monitor);
    }

    // [workspace, monitor] of the tree a window is in
    _find(win) {
        for (const [workspace, monitors] of this._trees) {
            for (const [monitor, tree] of monitors) {
                if (leaves(tree).some(leaf => leaf.win === win))
                    return [workspace, monitor];
            }
        }
        return null;
    }

    has(win) {
        return Boolean(this._find(win));
    }

    // Trees and windows back in step, then every window to its place
    _reconcile(windows) {
        const workspaces = new Set(Array.from({length: global.workspace_manager.n_workspaces},
            (_, i) => global.workspace_manager.get_workspace_by_index(i)));
        const placed = new Set();
        for (const [workspace, monitors] of this._trees) {
            if (!workspaces.has(workspace)) {
                this._trees.delete(workspace);
                continue;
            }
            for (const [monitor, tree] of monitors) {
                let kept = tree;
                for (const {win} of leaves(tree)) {
                    const stays = win === this.dragging || (this.eligible(win) &&
                        win.get_workspace() === workspace && win.get_monitor() === monitor);
                    if (stays)
                        placed.add(win);
                    else
                        kept = without(kept, win);
                }
                this._setTree(workspace, monitor, kept);
            }
        }
        for (const win of windows) {
            if (placed.has(win) || !this.eligible(win))
                continue;
            this._insert(win, win.get_workspace(), win.get_monitor());
            placed.add(win);
        }
        this.apply();
    }

    // Splits the focused window of that tree (or the largest) along its longer side
    _insert(win, workspace, monitor) {
        this._watch(win);
        const tree = this._tree(workspace, monitor);
        if (!tree) {
            this._setTree(workspace, monitor, {win});
            return;
        }
        const zones = layout(tree);
        const area = win.get_work_area_for_monitor(monitor);
        const size = ([, , w, h]) => w * area.width * h * area.height;
        let target = zones.has(this._lastFocus) ? this._lastFocus : null;
        if (!target) {
            for (const [other, zone] of zones) {
                if (!target || size(zone) > size(zones.get(target)))
                    target = other;
            }
        }
        const [, , w, h] = zones.get(target);
        this._setTree(workspace, monitor, splitAt(tree, target, win, w * area.width >= h * area.height));
    }

    // Every window of every tree to its place (maximized and fullscreen ones are left alone)
    apply() {
        for (const [, monitors] of this._trees) {
            for (const [monitor, tree] of monitors) {
                for (const [win, zone] of layout(tree)) {
                    if (win === this.dragging || win.is_fullscreen())
                        continue;
                    if (win.get_maximize_flags()) {
                        if (!this._isFresh(win))
                            continue;
                        win.unmaximize();
                    }
                    // Already there, position and size, or on its way
                    const key = `${monitor} ${zone.map(v => v.toFixed(4)).join(' ')}`;
                    const rect = this._tiling.zoneRect(zone, win.get_work_area_for_monitor(monitor));
                    const frame = win.get_frame_rect();
                    const there = !win.get_maximize_flags() && ['x', 'y', 'width', 'height'].every(k =>
                        Math.abs(frame[k] - rect[k]) <= 8);
                    const tries = win._materialAuto?.key === key ? win._materialAuto.tries : 0;
                    const state = win._materialTile;
                    if (there) {
                        win._materialAuto = {key, tries: 0};
                        if (this._tiling.state(win))
                            continue;
                    } else if (tries && state && GLib.get_monotonic_time() - state.time < IN_FLIGHT) {
                        this._recheck();
                        continue;
                    } else if (tries >= MAX_RETRIES) {
                        continue;
                    } else {
                        win._materialAuto = {key, tries: tries + 1};
                    }
                    this._tiling.tile(win, zone, monitor, {fill: true});
                }
            }
        }
    }

    // ----- Drag -----
    // Target under the pointer: another window of the trees (swap) or an empty monitor (move)
    dragTarget(win, x, y) {
        const monitor = global.display.get_current_monitor();
        const workspace = global.workspace_manager.get_active_workspace();
        const tree = this._tree(workspace, monitor);
        const area = win.get_work_area_for_monitor(monitor);
        for (const [other, zone] of layout(tree)) {
            if (other === win)
                continue;
            const rect = this._tiling.zoneRect(zone, area);
            if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height)
                return {win: other, rect};
        }
        if (!tree)
            return {monitor, workspace, rect: this._tiling.zoneRect([0, 0, 1, 1], area)};
        return null;
    }

    drop(win, target) {
        const from = this._find(win);
        if (target?.win) {
            const to = this._find(target.win);
            const trees = new Set([from, to].filter(Boolean).map(found => this._tree(...found)));
            for (const tree of trees) {
                for (const leaf of leaves(tree)) {
                    if (leaf.win === win)
                        leaf.win = target.win;
                    else if (leaf.win === target.win)
                        leaf.win = win;
                }
            }
        } else if (target?.monitor !== undefined && from) {
            this._setTree(...from, without(this._tree(...from), win));
            this._setTree(target.workspace, target.monitor, {win});
        }
        this.dragging = null;
        this.queue();
    }

    // Window resized by hand: the split lines its edges were on follow them
    resized(win) {
        const found = this._find(win);
        const state = this._tiling.state(win);
        if (!found || !state)
            return;
        const tree = this._tree(...found);
        const before = layout(tree).get(win);
        const after = state.zone;
        const adjust = (node, zone) => {
            if (node.win)
                return node.win === win;
            const [za, zb] = halves(node, zone);
            const [pos, size] = node.vertical ? [0, 2] : [1, 3];
            if (adjust(node.a, za)) {
                const edge = before[pos] + before[size];
                if (near(edge, za[pos] + za[size]) && !near(after[pos] + after[size], edge, 0.002))
                    node.ratio = clampRatio((after[pos] + after[size] - zone[pos]) / zone[size]);
                return true;
            }
            if (adjust(node.b, zb)) {
                if (near(before[pos], zb[pos]) && !near(after[pos], before[pos], 0.002))
                    node.ratio = clampRatio((after[pos] - zone[pos]) / zone[size]);
                return true;
            }
            return false;
        };
        adjust(tree, [0, 0, 1, 1]);
        this.apply();
    }

    // ----- Shortcuts -----
    // Swaps the focused window with its neighbor in that direction (dx, dy: -1, 0 or 1).
    // Returns false when there is none.
    swap(win, dx, dy) {
        const found = this._find(win);
        if (!found)
            return false;
        const zones = layout(this._tree(...found));
        const [x, y, w, h] = zones.get(win);
        let best = null, bestScore = -Infinity;
        for (const [other, [ox, oy, ow, oh]] of zones) {
            if (other === win)
                continue;
            // Next to it in that direction, overlapping it on the other axis
            const beside = dx < 0 ? near(ox + ow, x) : dx > 0 ? near(ox, x + w) : true;
            const above = dy < 0 ? near(oy + oh, y) : dy > 0 ? near(oy, y + h) : true;
            const overlap = dx ? Math.min(y + h, oy + oh) - Math.max(y, oy) : Math.min(x + w, ox + ow) - Math.max(x, ox);
            if (beside && above && overlap > 0.001 && overlap > bestScore) {
                best = other;
                bestScore = overlap;
            }
        }
        if (!best)
            return false;
        this.drop(win, {win: best});
        return true;
    }

    // For the checks: the zones of the trees
    zones(workspace, monitor) {
        return layout(this._tree(workspace, monitor));
    }

    relayout() {
        this._reconcile(global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null));
    }
}
