// Material GNOME: top bar chips that open and close instead of popping in and out.
//
// The chip grows in width from its place (its island grows with it, the neighbors make room) and
// fades in; it closes the same way, faster. Its content is cut at its edge meanwhile.

import Clutter from 'gi://Clutter';
import St from 'gi://St';

const OPEN_TIME = 350;   // ms, emphasized decelerate (M3 enter)
const CLOSE_TIME = 200;  // ms, emphasized accelerate (M3 exit)

const done = actor => {
    actor.width = -1;
    actor.clip_to_allocation = false;
};

// Shows (shown true) or hides the actor, animated once it is on screen and animations are on
export function reveal(actor, shown) {
    if (actor._materialShown === shown)
        return;
    const first = actor._materialShown === undefined;
    actor._materialShown = shown;
    const from = actor.visible ? actor.width : 0;
    actor.remove_transition('width');
    actor.remove_transition('opacity');
    const parent = actor.get_parent();
    if (first || !parent?.mapped || !St.Settings.get().enable_animations) {
        done(actor);
        actor.opacity = 255;
        actor.visible = shown;
        return;
    }
    actor.clip_to_allocation = true;
    if (shown) {
        // Measured shown (a hidden actor measures 0) at its own width
        if (!actor.visible)
            actor.set({opacity: 0, visible: true});
        actor.width = -1;
        const [, to] = actor.get_preferred_width(-1);
        actor.width = from;
        actor.ease({
            width: to,
            opacity: 255,
            duration: OPEN_TIME,
            mode: Clutter.AnimationMode.EASE_OUT_QUINT,
            onStopped: finished => {
                if (finished)
                    done(actor);
            },
        });
    } else {
        actor.width = from;
        actor.ease({
            width: 0,
            opacity: 0,
            duration: CLOSE_TIME,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onStopped: finished => {
                if (!finished)
                    return;
                actor.visible = false;
                done(actor);
                actor.opacity = 255;
            },
        });
    }
}
