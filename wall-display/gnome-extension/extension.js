// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

// Wall calendar tweaks:
//  - stylesheet.css keeps the on-screen keyboard's suggestion row a fixed height
//  - turns off GNOME's edge-swipe gestures (top: overview, bottom: keyboard). A kiosk
//    doesn't need them, and GNOME Shell 50.1 can crash in that code
//    (shell-edge-drag-gesture.c: is_near_monitor_edge).
export default class FamilyOskExtension extends Extension {
    enable() {
        this._disabled = new Set();
        this._scan();
        // the keyboard's gesture can be created after startup: rescan a few times
        this._timers = [1, 5, 30, 120].map(s => GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, s, () => {
            this._scan();
            return GLib.SOURCE_REMOVE;
        }));
    }

    _scan() {
        for (const action of global.stage.get_actions()) {
            if (action instanceof Shell.EdgeDragGesture && action.enabled) {
                action.enabled = false;
                this._disabled.add(action);
            }
        }
    }

    disable() {
        (this._timers || []).forEach(id => GLib.source_remove(id));
        this._timers = [];
        for (const action of this._disabled || [])
            action.enabled = true;
        this._disabled = new Set();
    }
}
