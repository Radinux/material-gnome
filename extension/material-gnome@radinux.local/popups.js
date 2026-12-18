// Material GNOME: popups (quick settings, clock, media, dock menus…) that unfold from what opened
// them instead of GNOME's short fade and slide.
//
// Opening: the popup grows from the point of its button (scale 0.85 → 1 with a slight overshoot,
// M3 expressive spatial spring) while it fades in quickly. Closing: it shrinks back toward the
// button and fades out, faster. Reduced motion: a fade only. Disabled animations: no animation
// (GNOME's ease() then takes no time).

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';

const OPEN_TIME = 400;        // ms, the growth (with its overshoot)
const OPEN_FADE_TIME = 150;   // ms, it is visible at once
const CLOSE_TIME = 180;       // ms
const FROM_SCALE = 0.85;      // of the popup's size, when it starts and ends

const followed = new Set(); // popups whose pivot follows their allocation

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
    switch (box._arrowSide) {
    case St.Side.TOP:
        y = 0;
        break;
    case St.Side.BOTTOM:
        y = 1;
        break;
    case St.Side.LEFT:
        x = 0;
        break;
    case St.Side.RIGHT:
        x = 1;
        break;
    }
    box.set_pivot_point(x, y);
}

function useMotion(animate) {
    return animate & BoxPointer.PopupAnimation.SLIDE &&
        St.Settings.get().reducedMotion !== St.ReducedMotion.REDUCE;
}

function open(animate, onComplete) {
    const full = animate & BoxPointer.PopupAnimation.FULL;
    const motion = useMotion(animate);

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

function close(animate, onComplete) {
    if (!this.visible)
        return;
    const full = animate & BoxPointer.PopupAnimation.FULL;
    const fade = animate & BoxPointer.PopupAnimation.FADE;
    const motion = useMotion(animate);
    if (motion)
        pivot(this);

    this._muteInput.enabled = true;
    this._muteKeys.enabled = true;

    this.remove_all_transitions();
    this.ease({
        opacity: fade ? 0 : 255,
        scale_x: motion ? FROM_SCALE : 1,
        scale_y: motion ? FROM_SCALE : 1,
        duration: full ? CLOSE_TIME : 0,
        mode: Clutter.AnimationMode.EASE_IN_QUAD,
        onComplete: () => {
            this.hide();
            this.opacity = 0;
            this.scale_x = this.scale_y = 1;
            this.translation_x = this.translation_y = 0;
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
        for (const box of followed) {
            box.disconnect(box._materialPivotId);
            box.disconnect(box._materialDestroyId);
            box.set_pivot_point(0, 0);
        }
        followed.clear();
    }
}
