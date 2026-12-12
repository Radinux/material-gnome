#!/usr/bin/env bash
# Preview of the login screen (GDM) with the Material GNOME theme, without touching GDM: headless GNOME
# Shell in its "gdm" session mode, private D-Bus, settings in a temporary file. The login dialog cannot
# reach the real GDM daemon from there: it is driven by hand. Screenshots: gdm.png, gdm-users.png and
# gdm-password.png in the given
# folder or $XDG_RUNTIME_DIR/preview-gdm. PREVIEW_GDM_DIR: theme folder (default: built from the current
# Material You files like install.sh does).
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-$XDG_RUNTIME_DIR/preview-gdm}
mkdir -p "$out"; rm -f "$out"/*.png "$out/done"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

theme=${PREVIEW_GDM_DIR:-}
if [[ -z $theme ]]; then
  theme="$tmp/theme"; mkdir -p "$theme"
  MATERIAL_GNOME_GDM_DIR="$theme" "$repo/bin/material-you-gnome-gdm"
fi

mkdir -p "$tmp/config/glib-2.0/settings" "$tmp/data/gnome-shell/extensions/shot@local"
ln -s "$repo/gdm/material-gnome-gdm@radinux.local" "$tmp/data/gnome-shell/extensions/"
cat > "$tmp/data/gnome-shell/extensions/shot@local/metadata.json" <<'JSON'
{"uuid": "shot@local", "name": "shot", "description": "screenshot", "shell-version": ["51"], "session-modes": ["gdm"]}
JSON
cat > "$tmp/data/gnome-shell/extensions/shot@local/extension.js" <<'JS'
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
const OUT = GLib.getenv('PREVIEW_GDM_OUT');
const wait = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));
async function shoot(name) {
    const stream = Gio.File.new_for_path(`${OUT}/${name}.png`).replace(null, false, Gio.FileCreateFlags.NONE, null);
    await new Shell.Screenshot().screenshot(false, stream);
    stream.close(null);
}
export default class Shot {
    enable() {
        (async () => {
            await wait(6000);
            await shoot('gdm');
            // No GDM daemon here: the dialog is driven by hand to show the user list and the password prompt
            const find = a => a.constructor.name === 'LoginDialog' ? a : a.get_children().map(find).find(Boolean);
            const dialog = find(global.stage);
            try {
                dialog._showUserList();
                await wait(1500);
                await shoot('gdm-users');
                const user = dialog._userManager.list_users().find(u => u.get_uid() >= 1000) ?? null;
                dialog._hideUserList();
                dialog._authPrompt.setUser(user);
                dialog._authPrompt.setQuestion('Password');
                dialog._authPrompt.updateSensitivity({sensitive: true});
                dialog._showPrompt();
                await wait(1500);
                await shoot('gdm-password');
            } catch (e) {
                console.warn(`preview-gdm: ${e}`);
            }
            GLib.file_set_contents(`${OUT}/done`, 'ok');
        })();
    }
    disable() {}
}
JS
cat > "$tmp/config/glib-2.0/settings/keyfile" <<KEYS
[org/gnome/shell]
enabled-extensions=['material-gnome-gdm@radinux.local', 'shot@local']

[org/gnome/desktop/interface]
enable-animations=false
cursor-theme='Material-You-Bibata'
KEYS

export GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME="$tmp/config" XDG_DATA_HOME="$tmp/data" \
       PREVIEW_GDM_OUT="$out" MATERIAL_GNOME_GDM_DIR="$theme"
unset WAYLAND_DISPLAY DISPLAY
dbus-run-session -- bash -c '
  gnome-shell --headless --no-x11 --mode=gdm --wayland-display=preview-gdm-$$ --virtual-monitor 1600x900 >"'"$out"'/log.txt" 2>&1 &
  pid=$!
  for _ in $(seq 60); do [[ -e "'"$out"'/done" ]] && break; kill -0 $pid 2>/dev/null || break; sleep 1; done
  kill $pid 2>/dev/null; wait $pid 2>/dev/null || true'
ls "$out"
grep -i "material\|JS ERROR" "$out/log.txt" | head -20 || true
