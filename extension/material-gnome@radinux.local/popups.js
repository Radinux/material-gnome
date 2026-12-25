// Material GNOME: popups (quick settings, clock, media, dock menus…) that unfold from what opened
// them instead of GNOME's short fade and slide.
//
// Opening: the popup grows from the point of its button (scale 0.85 → 1 with a slight overshoot,
// M3 expressive spatial spring) while it fades in quickly. Closing: it shrinks back toward the
// button and fades out, faster. Reduced motion: a fade only. Disabled animations: no animation
// (GNOME's ease() then takes no time).
//
// Menus of the center island (clock, weather, media): one shape of the island's color, pulled
// down like a roller blind (M3 container transform), the menu showing as it unrolls; it stays so
// while the menu is open, and rolls back up when it closes. The menu hangs from the island (or the
// full bar), stuck to it by round concave corners; under an island narrower than it, the corners go
// the other way, from the island's round ends out onto the menu. From one menu of the
// island to another (hovered, no click), the shape goes from one to the other.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const OPEN_TIME = 400;        // ms, the growth (with its overshoot)
const OPEN_FADE_TIME = 150;   // ms, it is visible at once
const CLOSE_TIME = 180;       // ms
const FROM_SCALE = 0.85;      // of the popup's size, when it starts and ends
const MORPH_TIME = 1000;      // ms, the menu pulled down from the island (M3 standard easing)
const MORPH_CLOSE_TIME = 300; // ms, rolled back up (emphasized accelerate)
const MORPH_SWITCH_TIME = 350; // ms, from one menu of the island to another (hovered, no click)
const MORPH_SWITCH_SHOW = 0.3; // of that change: the new content starts fading in
const HONEY_FILLET = 16;      // px, the concave corners where it sticks to the bar
const CARD_HIDDEN = ' background-color: transparent; border-color: transparent; box-shadow: none;';

const followed = new Set(); // popups whose pivot follows their allocation
const morphing = new Set(); // popups holding a shape grown out of the island

// Where the popup grows from: the middle of its button, on the side the button is. From its
// allocation, not its transformed place: that one is not known yet while it is being allocated
// (a NaN pivot breaks picking: the popup no longer takes clicks). Unknown yet: the last one is kept.
function pivot(box) {
    const source = box._sourceActor;
    const parent = box.get_parent();
    const {x1, y1, x2, y2} = box.get_allocation_box();
    if (!source?.mapped || !parent || !(x2 > x1) || !(y2 > y1))
        return;
    const [sx, sy] = source.get_transformed_position();
    const [sw, sh] = source.get_transformed_size();
    const [ox, oy] = parent.get_transformed_position();
    const clamp = v => Math.min(Math.max(v, 0), 1);
    let x = clamp((sx + sw / 2 - ox - x1) / (x2 - x1));
    let y = clamp((sy + sh / 2 - oy - y1) / (y2 - y1));
    if (!Number.isFinite(x) || !Number.isFinite(y))
        return;
    // On the visible edge of the card (its bin), not of the box: the box also holds the gap
    // to its button, and the card would slide across it (down to the dock as it closes)
    const bin = box.bin?.get_allocation_box();
    const edge = (v, size) => bin && size > 0 ? clamp(v / size) : null;
    switch (box._arrowSide) {
    case St.Side.TOP:
        y = edge(bin?.y1, y2 - y1) ?? 0;
        break;
    case St.Side.BOTTOM:
        y = edge(bin?.y2, y2 - y1) ?? 1;
        break;
    case St.Side.LEFT:
        x = edge(bin?.x1, x2 - x1) ?? 0;
        break;
    case St.Side.RIGHT:
        x = edge(bin?.x2, x2 - x1) ?? 1;
        break;
    }
    box.set_pivot_point(x, y);
}

const reduced = () => St.Settings.get().reducedMotion === St.ReducedMotion.REDUCE;

function useMotion(animate) {
    return animate & BoxPointer.PopupAnimation.SLIDE && !reduced();
}

// --- Container transform for the center island's menus ---
//
// One shape, described by: the middle of its neck (nx) and of the menu (cx), its top (the bottom
// of the island or the bar) and how far it goes up behind it (lift), the half-widths of the neck
// (a) and of the menu (b), its height, the menu's corners (r), the concave corners where it sticks
// (f) and its color. Full bar, or an island wider than the menu: the neck is the menu's width, the
// corners spread into the bar or the island's bottom. Island narrower than the menu: a rounded
// rectangle (one width, no concave corners).

// The center island, when the popup's button is in it
function islandOf(box) {
    const island = Main.panel?._centerBox;
    return island?.mapped && box._sourceActor && island.contains(box._sourceActor) ? island : null;
}

// The full bar (panel.js), when it is out
function fullBar() {
    if (!Main.panel?.has_style_class_name('material-attached'))
        return null;
    return Main.layoutManager.uiGroup.get_children().find(c =>
        c.has_style_class_name?.('material-panel-bar') && c.visible && c.opacity > 0) ?? null;
}

const mix = (a, b, t) => a + (b - a) * t;
const clamp = (t, lo = 0, hi = 1) => Math.min(Math.max(t, lo), hi);
const opaque = color => ({red: color.red, green: color.green, blue: color.blue, alpha: 255});

function rectOf(actor) {
    const [x, y] = actor.get_transformed_position();
    const [width, height] = actor.get_transformed_size();
    return {x, y, width, height};
}

function radiusOf(actor) {
    return actor.get_theme_node().get_border_radius(St.Corner.TOPLEFT);
}

// Floating islands: the island itself, a rounded rectangle, grows into the menu
function islandColor(morph) {
    const color = morph.island.get_theme_node().get_background_color();
    return color.alpha > 0 ? color : morph.content._materialColor;
}

// Island wider than the menu: the menu hangs from it, stuck to it by round concave corners that
// fit in its straight bottom, between its round ends. Island narrower (inv): the menu is under it
// and the concave corners go the other way, from the island's round ends out onto the menu's top
// edge. The island itself is drawn too (ex, ew, et, eh, er: its middle, half-width, top, height and
// corners), under its own background.
function islandTarget(morph) {
    const i = rectOf(morph.island), c = rectOf(morph.content);
    const R = Math.min(radiusOf(morph.island), i.height / 2, i.width / 2);
    const island = {ex: i.x + i.width / 2, ew: i.width / 2, et: i.y, eh: i.height, er: R};
    const shape = {...hungFrom(morph, i, islandColor(morph)), ...island};
    // Room for the corners on each side
    const left = c.x - (i.x + R), right = i.x + i.width - R - (c.x + c.width);
    if (left >= 0 && right >= 0)
        return {...shape, inv: false, f: Math.min(HONEY_FILLET, left, right)};
    // Under the island: the corners end on the menu's top edge, before its own round corners
    const r = shape.r;
    const room = Math.max(Math.min(i.x + R - r - c.x, c.x + c.width - r - (i.x + i.width - R)), 0);
    return {...shape, inv: true, nx: island.ex, a: island.ew,
        f: Math.min(HONEY_FILLET, Math.sqrt(R * R + room * room) - R)};
}

// The menu hanging from the bottom of a wider host (the full bar, or the island when it is wider
// than the menu), stuck to it by round concave corners
function hungFrom(morph, host, color) {
    const c = rectOf(morph.content);
    const top = host.y + host.height;
    const cx = c.x + c.width / 2;
    return {nx: cx, cx, top, lift: 1, a: c.width / 2, b: c.width / 2,
        height: c.y + c.height - top, r: morph.content._materialRadius ?? radiusOf(morph.content),
        f: HONEY_FILLET, ex: cx, ew: 0, et: top, eh: 0, er: 0, inv: false, color};
}

function honeyShape(morph) {
    return hungFrom(morph, rectOf(morph.bar), honeyColor(morph));
}

function honeyColor(morph) {
    const color = morph.bar.get_theme_node().get_background_color();
    return color.alpha > 0 ? color : morph.content._materialColor;
}

function mixShape(from, to, t) {
    const color = {};
    const fc = from.color.alpha > 0 ? from.color : to.color;
    const tc = to.color.alpha > 0 ? to.color : fc;
    for (const k of ['red', 'green', 'blue'])
        color[k] = Math.round(mix(fc[k], tc[k], t));
    color.alpha = 255;
    const shape = {color, inv: to.inv};
    for (const k of ['nx', 'cx', 'top', 'lift', 'a', 'b', 'height', 'r', 'f', 'ex', 'ew', 'et', 'eh', 'er'])
        shape[k] = mix(from[k], to[k], t);
    return shape;
}

// Drawn: the island stretched (if it is), and the menu hanging under it (concave corners), from
// up in the bar or the island to the menu's bottom
function drawMorph(morph, shape) {
    morph.shape = shape;
    const {actor} = morph;
    const stretched = shape.ew > 0;
    const neck = shape.inv ? shape.nx : shape.cx;
    let left = Math.min(neck - shape.a - shape.f, shape.cx - shape.b);
    let right = Math.max(neck + shape.a + shape.f, shape.cx + shape.b);
    let top = shape.top - shape.lift;
    if (stretched) {
        left = Math.min(left, shape.ex - shape.ew);
        right = Math.max(right, shape.ex + shape.ew);
        top = Math.min(top, shape.et);
    }
    const bottom = Math.max(shape.top + shape.height, stretched ? shape.et + shape.eh : 0);
    actor.set_position(Math.floor(left), Math.floor(top));
    actor.set_size(Math.ceil(right - left) + 2, Math.max(Math.ceil(bottom - top) + 2, 1));
    actor.queue_repaint();
}

const K = 0.5523; // quarter circle

function paintMorph(actor, morph) {
    const shape = morph.shape;
    if (!shape)
        return;
    const cr = actor.get_context();
    const {red, green, blue} = shape.color;
    cr.setSourceRGBA(red / 255, green / 255, blue / 255, 1);
    if (shape.ew > 0) {
        roundedRect(cr, shape.ex - shape.ew - actor.x, shape.et - actor.y,
            shape.ex + shape.ew - actor.x, shape.et + shape.eh - actor.y, shape.er);
        cr.fill();
    }
    if (shape.height > 0) {
        (shape.inv ? under : hung)(cr, shape, actor);
        cr.fill();
    }
    cr.$dispose();
}

function roundedRect(cr, x0, y0, x1, y1, radius) {
    const r = Math.max(Math.min(radius, (x1 - x0) / 2, (y1 - y0) / 2), 0);
    cr.moveTo(x0 + r, y0);
    cr.lineTo(x1 - r, y0);
    cr.curveTo(x1 - r + K * r, y0, x1, y0 + r - K * r, x1, y0 + r);
    cr.lineTo(x1, y1 - r);
    cr.curveTo(x1, y1 - r + K * r, x1 - r + K * r, y1, x1 - r, y1);
    cr.lineTo(x0 + r, y1);
    cr.curveTo(x0 + r - K * r, y1, x0, y1 - r + K * r, x0, y1 - r);
    cr.lineTo(x0, y0 + r);
    cr.curveTo(x0, y0 + r - K * r, x0 + r - K * r, y0, x0 + r, y0);
    cr.closePath();
}

// The menu under a narrower island: from inside the island, round concave corners tangent to its
// round ends and to the menu's top edge, then the menu's rounded rectangle
function under(cr, shape, actor) {
    const H = Math.max(shape.height, 0), y0 = shape.top - actor.y;
    const L = shape.cx - actor.x, b = Math.max(shape.b, 0), R = shape.er;
    const f = Math.min(shape.f, H);
    const yt = y0 + f, yb = y0 + H;
    const r = Math.max(Math.min(shape.r, b, (yb - yt) / 2), 0);
    const cl = shape.nx - shape.a + R - actor.x, cRight = shape.nx + shape.a - R - actor.x, cy = y0 - R;
    const dx = Math.sqrt(f * f + 2 * R * f);
    cr.moveTo(cl, cy);
    if (f > 0.5)
        cr.arc(cl - dx, y0, f, Math.atan2(-R, dx), Math.PI / 2);
    else
        cr.lineTo(cl, y0);
    cr.lineTo(L - b + r, yt);
    cr.curveTo(L - b + r - K * r, yt, L - b, yt + r - K * r, L - b, yt + r);
    cr.lineTo(L - b, yb - r);
    cr.curveTo(L - b, yb - r + K * r, L - b + r - K * r, yb, L - b + r, yb);
    cr.lineTo(L + b - r, yb);
    cr.curveTo(L + b - r + K * r, yb, L + b, yb - r + K * r, L + b, yb - r);
    cr.lineTo(L + b, yt + r);
    cr.curveTo(L + b, yt + r - K * r, L + b - r + K * r, yt, L + b - r, yt);
    if (f > 0.5)
        cr.arc(cRight + dx, y0, f, Math.PI / 2, Math.atan2(-R, -dx) + 2 * Math.PI);
    else
        cr.lineTo(cRight, y0);
    cr.lineTo(cRight, cy);
    cr.closePath();
}

// The menu hanging from the bar or the island: up into it (lift), concave corners, the menu's
// rounded bottom
function hung(cr, shape, actor) {
    const L = shape.cx - actor.x, y0 = shape.top - actor.y, yu = y0 - shape.lift, H = Math.max(shape.height, 0);
    const a = Math.max(shape.a, 0), b = Math.max(shape.b, 0);
    const r = Math.min(shape.r, b, H / 2);
    const f = Math.min(shape.f, Math.max(H - r, 0));
    const yb = y0 + H, mid = (y0 + f + yb - r) / 2;
    cr.moveTo(L - a - f, yu);
    cr.lineTo(L - a - f, y0);
    cr.curveTo(L - a - f + K * f, y0, L - a, y0 + f - K * f, L - a, y0 + f);
    cr.curveTo(L - a, mid, L - b, mid, L - b, yb - r);
    cr.curveTo(L - b, yb - r + K * r, L - b + r - K * r, yb, L - b + r, yb);
    cr.lineTo(L + b - r, yb);
    cr.curveTo(L + b - r + K * r, yb, L + b, yb - r + K * r, L + b, yb - r);
    cr.curveTo(L + b, mid, L + a, mid, L + a, y0 + f);
    cr.curveTo(L + a, y0 + f - K * f, L + a + f - K * f, y0, L + a + f, y0);
    cr.lineTo(L + a + f, yu);
    cr.closePath();
}

// Where the shape goes, for the menu it holds now
function targetOf(morph) {
    return morph.bar ? honeyShape(morph) : islandTarget(morph);
}

// The shape at a point of its unrolling (0: rolled up, 1: down), its width from the start
function unrolled(morph, target, progress, ease) {
    return {...target, height: target.height * ease(progress)};
}

// The menu's own card would show inside the shape (another tone, its outline and shadow): the
// shape is its only surface. Hidden by its inline style, which wins over the theme and over the
// colors a menu sets itself (the media card's, from the cover; added again when it changes them).
// Its corners and color are kept for the shape.
function hideCard(content) {
    const style = content.get_style() ?? '';
    if (style.includes(CARD_HIDDEN))
        return;
    const node = content.get_theme_node();
    content._materialRadius = node.get_border_radius(St.Corner.TOPLEFT);
    content._materialColor = opaque(node.get_background_color());
    content.set_style(style + CARD_HIDDEN);
}

function showCard(content) {
    content.disconnectObject(hideCard);
    const style = (content.get_style() ?? '').replace(CARD_HIDDEN, '');
    content.set_style(style || null);
}

function bindMorph(morph, box) {
    const content = box.bin.get_child() ?? box.bin;
    if (!content._materialHidden) {
        content._materialHidden = true;
        hideCard(content);
        content.connectObject('notify::style', () => hideCard(content), hideCard);
    }
    morph.box = box;
    morph.content = content;
    content.connectObject('notify::allocation', morph.follow, morph);
    box.connectObject('destroy', () => stopMorph(box), morph);
    // A click on it while it unrolls (GNOME mutes it until then): it closes at once
    box._muteInput.connectObject('recognize', () => {
        if (morph.timeline && !morph.closing)
            box._delegate?.close();
    }, morph);
    box._materialMorph = morph;
    morphing.add(box);
}

// The popup lets go of the shape (another menu of the island takes it, or it is gone)
function unbindMorph(morph) {
    const {box, content} = morph;
    content.disconnectObject(morph);
    box.disconnectObject(morph);
    box._muteInput.disconnectObject(morph);
    box._materialMorph = null;
    morphing.delete(box);
}

// Its card stays see-through while it fades out over the shape: given back once it is hidden
function giveCardBack(box) {
    const content = box.bin.get_child() ?? box.bin;
    if (box._materialMorph || !content._materialHidden)
        return;
    content._materialHidden = false;
    showCard(content);
}

function stopMorph(box) {
    const morph = box._materialMorph;
    if (!morph)
        return;
    box.remove_clip();
    unbindMorph(morph);
    giveCardBack(box);
    morph.timeline?.stop();
    morph.timeline = null;
    if (morph.laterId)
        global.compositor.get_laters().remove(morph.laterId);
    morph.island.disconnectObject(morph);
    morph.actor.destroy();
}

// The shape under the top bar: the island and its chips (or the full bar) stay on top of it, the
// menu's content above it. One per popup, kept while the menu is open, drawn back when it closes.
function morphOf(box, island) {
    if (box._materialMorph)
        return box._materialMorph;
    const bar = fullBar();
    const actor = new St.DrawingArea({reactive: false});
    Main.layoutManager.uiGroup.insert_child_below(actor, Main.layoutManager.panelBox);
    const morph = {actor, island, bar, box: null, content: null, timeline: null, laterId: 0, shape: null};
    actor.connect('repaint', () => paintMorph(actor, morph));
    // Open: follows the menu (its size changes) and the island
    morph.follow = () => {
        if (morph.timeline || morph.laterId)
            return;
        morph.laterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            morph.laterId = 0;
            if (!morph.timeline && morph.content?.mapped)
                drawMorph(morph, targetOf(morph));
            return GLib.SOURCE_REMOVE;
        });
    };
    island.connectObject('notify::allocation', morph.follow, morph);
    bindMorph(morph, box);
    return morph;
}

// Another menu of the same island holding its shape (the pointer went from the clock to the
// weather without a click): GNOME closes that one first, its shape may be drawing back already
function neighbourOf(box, island) {
    for (const other of morphing) {
        if (other !== box && other._materialMorph?.island === island)
            return other;
    }
    return null;
}

// That menu gives its shape up and fades out on its own
function letGo(other) {
    const morph = other._materialMorph;
    const closing = morph.closing;
    morph.timeline?.stop();
    morph.timeline = null;
    morph.closing = null;
    unbindMorph(morph);
    if (!closing)
        return morph; // GNOME's own fade closes it
    other.remove_all_transitions();
    other.ease({
        opacity: 0,
        duration: Math.round(MORPH_SWITCH_TIME * 0.4 * other.opacity / 255),
        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        onComplete: () => {
            other.hide();
            other.opacity = 0;
            other.remove_clip();
            giveCardBack(other);
            closing();
        },
    });
    return morph;
}

function runMorph(morph, duration, onFrame, onDone) {
    morph.timeline?.stop();
    const timeline = new Clutter.Timeline({actor: morph.actor, duration});
    morph.timeline = timeline;
    timeline.connect('new-frame', () => onFrame(timeline.get_elapsed_time() / timeline.duration));
    timeline.connect('completed', () => {
        if (morph.timeline !== timeline)
            return;
        morph.timeline = null;
        onDone();
    });
    timeline.start();
}

// The menu shows as far as the shape has rolled down
function reveal(box, shape) {
    const [, y] = box.get_transformed_position();
    box.set_clip(0, 0, box.width, Math.max(shape.top + shape.height - y, 0));
}

function morphOpen(island, onComplete) {
    this.remove_all_transitions();
    this.scale_x = this.scale_y = 1;
    this.translation_x = this.translation_y = 0;
    this._muteKeys.enabled = false;

    let morph = this._materialMorph;
    const other = morph ? null : neighbourOf(this, island);
    if (other) {
        // The shape goes from that menu's place to this one's, the menu fades in on it
        morph = letGo(other);
        bindMorph(morph, this);
    } else {
        morph = morphOf(this, island);
    }
    morph.closing = null;

    if (other) {
        const from = morph.shape;
        this.opacity = 0;
        this.show();
        runMorph(morph, MORPH_SWITCH_TIME, linear => {
            const to = morph.content.mapped ? targetOf(morph) : from;
            drawMorph(morph, mixShape(from, to, emphasized(linear)));
            this.opacity = Math.round(255 * clamp((linear - MORPH_SWITCH_SHOW) / (1 - MORPH_SWITCH_SHOW)));
        }, () => {
            morph.progress = 1;
            drawMorph(morph, targetOf(morph));
            this.opacity = 255;
            this._muteInput.enabled = false;
            onComplete?.();
        });
        return;
    }

    // Pulled down like a roller blind: from rolled up, or from where it was rolling back up
    this.opacity = 255;
    this.set_clip(0, 0, 0, 0);
    this.show();
    const start = morph.progress ?? 0;
    runMorph(morph, MORPH_TIME * (1 - start), linear => {
        // The menu's place is known once it is laid out: read again at each frame
        if (!morph.content.mapped)
            return;
        morph.progress = mix(start, 1, linear);
        const shape = unrolled(morph, targetOf(morph), morph.progress, emphasized);
        drawMorph(morph, shape);
        reveal(this, shape);
    }, () => {
        morph.progress = 1;
        drawMorph(morph, targetOf(morph));
        this.remove_clip();
        this._muteInput.enabled = false;
        onComplete?.();
    });
}

function morphClose(island, onComplete) {
    this.remove_all_transitions();
    this._muteInput.enabled = true;
    this._muteKeys.enabled = true;

    // Rolled back up (the menu, then the island)
    const morph = morphOf(this, island);
    const start = morph.progress ?? 1;
    morph.closing = () => onComplete?.();
    runMorph(morph, Math.max(MORPH_CLOSE_TIME * start, 1), linear => {
        morph.progress = mix(start, 0, linear);
        const shape = unrolled(morph, targetOf(morph), morph.progress, t => 1 - accelerated(1 - t));
        drawMorph(morph, shape);
        reveal(this, shape);
    }, () => {
        morph.closing = null;
        stopMorph(this);
        this.hide();
        this.opacity = 0;
        onComplete?.();
    });
}

// M3 standard (a gradual start, then a long settling) / emphasized accelerate
const emphasizedCurve = cubicBezier(0.2, 0, 0, 1);
const acceleratedCurve = cubicBezier(0.3, 0, 0.8, 0.15);
const emphasized = t => emphasizedCurve(clamp(t));
const accelerated = t => acceleratedCurve(clamp(t));

function cubicBezier(x1, y1, x2, y2) {
    const at = (p1, p2, t) => 3 * p1 * t * (1 - t) ** 2 + 3 * p2 * t * t * (1 - t) + t ** 3;
    return x => {
        let lo = 0, hi = 1, t = x;
        for (let i = 0; i < 20; i++) {
            t = (lo + hi) / 2;
            if (at(x1, x2, t) < x)
                lo = t;
            else
                hi = t;
        }
        return at(y1, y2, t);
    };
}

function open(animate, onComplete) {
    release(this);
    // The island's menus (clock, weather, media) all hang centered under the island, not
    // under their own chip
    const centre = islandOf(this);
    if (centre && this._sourceActor !== centre)
        this.setPosition(centre, 0.5);
    const full = animate & BoxPointer.PopupAnimation.FULL;
    const motion = useMotion(animate);
    const island = full && motion ? islandOf(this) : null;
    if (island) {
        morphOpen.call(this, island, onComplete);
        return;
    }
    // From one menu of the island to another without a click: GNOME fades only, the shape follows
    const near = animate !== BoxPointer.PopupAnimation.NONE && !reduced() ? islandOf(this) : null;
    if (near && neighbourOf(this, near)) {
        morphOpen.call(this, near, onComplete);
        return;
    }
    stopMorph(this);

    this.remove_all_transitions();
    this.opacity = animate & BoxPointer.PopupAnimation.FADE ? 0 : 255;
    this.translation_x = this.translation_y = 0;
    this._muteKeys.enabled = false;
    this.show();

    if (motion) {
        pivot(this);
        // The first time it is shown it has no place yet: the pivot follows its first allocation
        if (!followed.has(this)) {
            followed.add(this);
            this._materialPivotId = this.connect('notify::allocation', () => {
                if (this.get_transition('scale-x'))
                    pivot(this);
            });
            this._materialDestroyId = this.connect('destroy', () => followed.delete(this));
        }
        this.scale_x = this.scale_y = FROM_SCALE;
    } else {
        this.scale_x = this.scale_y = 1;
    }

    // Usable once it is visible, while it settles
    this.ease({
        opacity: 255,
        duration: full ? OPEN_FADE_TIME : 0,
        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        onComplete: () => {
            this._muteInput.enabled = false;
            onComplete?.();
        },
    });
    this.ease({
        scale_x: 1,
        scale_y: 1,
        duration: full && motion ? OPEN_TIME : 0,
        mode: Clutter.AnimationMode.EASE_OUT_BACK,
    });
}

// The popup kept at its place (GNOME's _reposition, run at each allocation, shadowed)
function hold(box) {
    const {x1, y1} = box.get_allocation_box();
    box._reposition = allocationBox => allocationBox.set_origin(x1, y1);
}

function release(box) {
    delete box._reposition;
}

function close(animate, onComplete) {
    if (!this.visible)
        return;
    const full = animate & BoxPointer.PopupAnimation.FULL;
    const fade = animate & BoxPointer.PopupAnimation.FADE;
    const motion = useMotion(animate);
    // Grown out of the island: drawn back into it, also when GNOME fades only (the pointer went
    // on to a menu out of the island)
    const island = (full && motion) || (this._materialMorph && !reduced()) ? islandOf(this) : null;
    if (this._materialMorph?.closing)
        return; // already drawing back into the island
    if (island) {
        morphClose.call(this, island, onComplete);
        return;
    }
    stopMorph(this);
    if (motion)
        pivot(this);
    // It stays where it is while it closes: GNOME places it again on its button at each
    // allocation, and the button changes as the menu closes (no longer active): the card jumped
    hold(this);

    this._muteInput.enabled = true;
    this._muteKeys.enabled = true;

    this.remove_all_transitions();
    this.ease({
        opacity: fade ? 0 : 255,
        scale_x: motion ? FROM_SCALE : 1,
        scale_y: motion ? FROM_SCALE : 1,
        duration: full ? CLOSE_TIME : 0,
        // Going at once (an ease-in stood still the first frames after the click: it felt late)
        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        onComplete: () => {
            this.hide();
            this.opacity = 0;
            this.scale_x = this.scale_y = 1;
            this.translation_x = this.translation_y = 0;
            release(this);
            giveCardBack(this);
            onComplete?.();
        },
    });
}

export class MaterialPopups {
    constructor() {
        const proto = BoxPointer.BoxPointer.prototype;
        this._original = {open: proto.open, close: proto.close};
        proto.open = open;
        proto.close = close;
    }

    destroy() {
        Object.assign(BoxPointer.BoxPointer.prototype, this._original);
        for (const box of [...morphing])
            stopMorph(box);
        for (const box of followed) {
            box.disconnect(box._materialPivotId);
            box.disconnect(box._materialDestroyId);
            box.set_pivot_point(0, 0);
        }
        followed.clear();
    }
}
