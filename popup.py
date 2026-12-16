import json
import sys

import gi

gi.require_version("Gdk", "4.0")
gi.require_version("Gtk", "4.0")
from gi.repository import Gdk, GLib, Gtk, Pango

ARM_DELAY_MS = 500
TIMEOUT_SECONDS = 540
DOES_NOT_FIT_EXIT_CODE = 2


class Popup:
    def __init__(self, request):
        self.request = request
        self.is_multi = request.get("multi", False)
        self.picked = set()
        self.is_armed = False
        self.result = None
        self.is_cut = False
        self.buttons = []
        self.loop = GLib.MainLoop()
        self.window = self.build_window()

    def build_window(self):
        window = Gtk.Window(title=self.request["title"])
        window.set_default_size(640, -1)
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8)
        for side in ("top", "bottom", "start", "end"):
            getattr(box, f"set_margin_{side}")(16)
        scroller = Gtk.ScrolledWindow(propagate_natural_height=True, max_content_height=360)
        self.scroller = scroller
        scroller.set_child(self.build_label(self.request["text"]))
        box.append(scroller)
        for index, option in enumerate(self.request["options"]):
            button = self.build_button(index, option)
            self.buttons.append(button)
            box.append(button)
        hint = "Numbers toggle, Enter confirms, Esc closes" if self.is_multi else "Press a number, Esc closes"
        box.append(self.build_label(hint))
        keys = Gtk.EventControllerKey()
        keys.set_propagation_phase(Gtk.PropagationPhase.CAPTURE)
        keys.connect("key-pressed", self.on_key)
        window.add_controller(keys)
        window.connect("close-request", lambda _: self.loop.quit())
        window.set_child(box)
        return window

    def build_label(self, text):
        return Gtk.Label(label=text, wrap=True, wrap_mode=Pango.WrapMode.WORD_CHAR, xalign=0)

    def build_button(self, index, option):
        detail = option.get("detail")
        text = f"{index + 1}. {option['label']}" + (f"\n    {detail}" if detail else "")
        button = Gtk.ToggleButton() if self.is_multi else Gtk.Button()
        button.set_child(self.build_label(text))
        button.connect("clicked", lambda _: self.on_click(index))
        return button

    def on_click(self, index):
        if not self.is_armed:
            return
        if self.is_multi:
            self.picked ^= {index}
            return
        self.finish([index])

    def on_key(self, _controller, keyval, _keycode, _state):
        if keyval == Gdk.KEY_Escape:
            self.loop.quit()
            return True
        if not self.is_armed:
            return True
        if self.is_multi and keyval in (Gdk.KEY_Return, Gdk.KEY_KP_Enter):
            if self.picked:
                self.finish(sorted(self.picked))
            return True
        character = chr(Gdk.keyval_to_unicode(keyval) or 0)
        if character not in "123456789" or int(character) > len(self.buttons):
            return False
        button = self.buttons[int(character) - 1]
        if self.is_multi:
            button.set_active(not button.get_active())
            self.picked = {i for i, item in enumerate(self.buttons) if item.get_active()}
        else:
            self.finish([int(character) - 1])
        return True

    def arm(self):
        adjustment = self.scroller.get_vadjustment()
        if self.request.get("mustFit") and adjustment.get_upper() > adjustment.get_page_size() + 1:
            self.is_cut = True
            self.loop.quit()
            return GLib.SOURCE_REMOVE
        self.is_armed = True
        return GLib.SOURCE_REMOVE

    def finish(self, picked):
        self.result = picked
        self.loop.quit()

    def run(self):
        GLib.timeout_add(ARM_DELAY_MS, self.arm)
        GLib.timeout_add_seconds(TIMEOUT_SECONDS, self.loop.quit)
        self.window.present()
        self.loop.run()
        return self.result


def main():
    popup = Popup(json.load(sys.stdin))
    picked = popup.run()
    if popup.is_cut:
        return DOES_NOT_FIT_EXIT_CODE
    if picked is None:
        return 1
    print(json.dumps({"picked": picked}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
