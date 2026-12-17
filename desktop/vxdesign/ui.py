"""The VX Design window and tray icon (tkinter + pystray).

Closing the window leaves the app running in the tray. tkinter must only be touched on the main thread, so the tray menu
and background threads hand work to it through a queue that the window drains several times a second.
"""
from __future__ import annotations

import base64
import io
import os
import queue
import threading
import time
import tkinter as tk
import webbrowser
from pathlib import Path
from tkinter import messagebox, ttk

from . import VERSION, core, icon

INK = "#0c111a"
MUTED = "#5b6676"
DOT_COLOURS = {"green": "#34c759", "blue": "#3f8fd8", "amber": "#e39a2f", "red": "#d64545", "grey": "#8a94a3"}
FONT = "Segoe UI" if os.name == "nt" else "TkDefaultFont"


def tk_image(img) -> tk.PhotoImage:
    """A Pillow image as a Tk image (Tk 8.6 reads PNG itself, so PIL.ImageTk isn't needed)."""
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return tk.PhotoImage(data=base64.b64encode(buf.getvalue()))


def open_path(path: Path) -> None:
    if os.name == "nt":
        os.startfile(str(path))  # noqa: S606 - opens the log in the default text editor
    else:
        webbrowser.open(path.resolve().as_uri())


def ago(t: float) -> str:
    m = int((time.time() - t) // 60)
    return "just now" if m < 1 else f"{m} min ago" if m < 60 else f"{m // 60} h ago"


class App:
    def __init__(self, ctl: core.Controller, inst: core.Instance, show: bool, after_update: bool):
        self.ctl, self.inst = ctl, inst
        self.calls: "queue.Queue" = queue.Queue()
        ctl.on_change = lambda: self.calls.put(self.refresh)
        ctl.on_quit = lambda: self.calls.put(self.quit_now)
        self.tray = None
        self.last: dict | None = None
        self.last_tray: tuple | None = None
        self.page = None

        self.root = tk.Tk()
        self.root.withdraw()
        self.root.title("VX Design")
        self.root.resizable(False, False)
        self.root.protocol("WM_DELETE_WINDOW", self.hide)
        try:
            self._icon_img = tk_image(icon.app_icon(64))
            self.root.iconphoto(True, self._icon_img)
            self._logo = tk_image(icon.app_icon(40))
        except Exception as e:  # noqa: BLE001
            core.log(f"icon not shown: {e}")
            self._logo = None
        self._style()
        self._build()
        self.refresh()
        if show:
            self.show()
        self._start_tray()
        if after_update:
            self.notify(f"VX Design was updated to version {VERSION}.")
        inst.listen(self._command)
        self.root.after(200, self._tick)

    # ---- look ------------------------------------------------------------------------------------
    def _style(self) -> None:
        st = ttk.Style(self.root)
        for theme in ("vista", "clam"):
            if theme in st.theme_names():
                st.theme_use(theme)
                break
        st.configure(".", font=(FONT, 10))
        st.configure("H1.TLabel", font=(FONT, 15, "bold"))
        st.configure("H2.TLabel", font=(FONT, 11, "bold"))
        st.configure("Muted.TLabel", foreground=MUTED)
        st.configure("Error.TLabel", foreground=DOT_COLOURS["red"])
        st.configure("Code.TLabel", font=(FONT, 26, "bold"))
        st.configure("Big.TButton", font=(FONT, 11, "bold"), padding=(18, 8))
        st.configure("Link.TLabel", foreground="#1a6fb0")

    def _link(self, parent, text: str, command) -> ttk.Label:
        lab = ttk.Label(parent, text=text, style="Link.TLabel", cursor="hand2")
        lab.bind("<Button-1>", lambda _e: command())
        return lab

    def _build(self) -> None:
        r = self.root
        head = tk.Frame(r, bg=INK, padx=18, pady=12)
        head.pack(fill="x")
        if self._logo:
            tk.Label(head, image=self._logo, bg=INK).pack(side="left")
        names = tk.Frame(head, bg=INK)
        names.pack(side="left", padx=10)
        tk.Label(names, text="VX Design", bg=INK, fg="#e6ebf2", font=(FONT, 14, "bold")).pack(anchor="w")
        tk.Label(names, text="Design steps on this computer", bg=INK, fg="#a9b5c7", font=(FONT, 9)).pack(anchor="w")

        self.body = ttk.Frame(r, padding=(22, 18, 22, 12))
        self.body.pack(fill="both", expand=True)
        self.body.configure(width=620, height=430)
        self.body.pack_propagate(False)
        self.pages = {name: ttk.Frame(self.body) for name in ("connect", "waiting", "main")}
        self._build_connect(self.pages["connect"])
        self._build_waiting(self.pages["waiting"])
        self._build_main(self.pages["main"])

        foot = ttk.Frame(r, padding=(22, 0, 22, 14))
        foot.pack(fill="x")
        ttk.Separator(foot).pack(fill="x", pady=(0, 8))
        row = ttk.Frame(foot)
        row.pack(fill="x")
        self.foot_left = ttk.Label(row, style="Muted.TLabel")
        self.foot_left.pack(side="left")
        self._disc = (ttk.Label(row, text="·", style="Muted.TLabel"), self._link(row, "Disconnect…", self.disconnect))
        self._link(row, "View log", lambda: open_path(self.ctl.paths.log_file)).pack(side="right")
        ttk.Label(row, text="·", style="Muted.TLabel").pack(side="right", padx=4)
        self._link(row, "Updates", self.check_updates).pack(side="right")
        ttk.Label(row, text="·", style="Muted.TLabel").pack(side="right", padx=4)
        ttk.Label(row, text=f"v{VERSION}", style="Muted.TLabel").pack(side="right")

    def _build_connect(self, f) -> None:
        ttk.Label(f, text="Connect this computer", style="H1.TLabel").pack(anchor="w")
        ttk.Label(f, wraplength=560, justify="left", text=(
            "VX Design runs your projects' design steps here, on this computer. Connect it to your VX Design account "
            "to start.")).pack(anchor="w", pady=(10, 6))
        ttk.Label(f, wraplength=560, justify="left", style="Muted.TLabel", text=(
            "Your browser opens vx-design.com. Sign in if it asks, check the code, then click Connect. There is nothing "
            "to copy or type, and no key to enter: AI work is done by VX Design and billed to your account at cost.")
        ).pack(anchor="w")
        self.connect_error = ttk.Label(f, wraplength=560, justify="left", style="Error.TLabel")
        self.connect_error.pack(anchor="w", pady=(14, 0))
        ttk.Button(f, text="Connect this computer", style="Big.TButton",
                   command=lambda: self.ctl.begin_connect(webbrowser.open)).pack(anchor="w", pady=(16, 0))

    def _build_waiting(self, f) -> None:
        ttk.Label(f, text="Finish in your browser", style="H1.TLabel").pack(anchor="w")
        ttk.Label(f, wraplength=560, justify="left", text=(
            "We opened vx-design.com in your browser. Sign in if it asks, check that the page shows this code, then "
            "click Connect.")).pack(anchor="w", pady=(10, 14))
        self.code_label = ttk.Label(f, style="Code.TLabel", text="")
        self.code_label.pack(anchor="w")
        ttk.Label(f, style="Muted.TLabel", text="Waiting for you to click Connect…").pack(anchor="w", pady=(8, 18))
        row = ttk.Frame(f)
        row.pack(anchor="w")
        ttk.Button(row, text="Open the page again", command=self.reopen_link).pack(side="left")
        ttk.Button(row, text="Cancel", command=self.ctl.cancel_connect).pack(side="left", padx=(8, 0))

    def _build_main(self, f) -> None:
        card = ttk.Frame(f)
        card.pack(fill="x")
        self.dot = tk.Canvas(card, width=16, height=16, highlightthickness=0, bd=0)
        self.dot.pack(side="left", anchor="n", pady=(6, 0))
        self.dot_item = self.dot.create_oval(2, 2, 14, 14, fill=DOT_COLOURS["grey"], outline="")
        text = ttk.Frame(card)
        text.pack(side="left", fill="x", expand=True, padx=(10, 0))
        self.headline = ttk.Label(text, style="H1.TLabel")
        self.headline.pack(anchor="w")
        self.detail = ttk.Label(text, style="Muted.TLabel", wraplength=540, justify="left")
        self.detail.pack(anchor="w")

        ttk.Separator(f).pack(fill="x", pady=12)
        ttk.Label(f, text="Recently finished", style="H2.TLabel").pack(anchor="w")
        self.recent = ttk.Label(f, style="Muted.TLabel", wraplength=560, justify="left")
        self.recent.pack(anchor="w", pady=(2, 0))

        ttk.Separator(f).pack(fill="x", pady=12)
        ttk.Label(f, text="What this computer can do", style="H2.TLabel").pack(anchor="w")
        krow = ttk.Frame(f)
        krow.pack(fill="x", pady=(2, 0))
        self.kicad_label = ttk.Label(krow, wraplength=400, justify="left")
        self.kicad_label.pack(side="left", fill="x", expand=True)
        self.kicad_btn = ttk.Button(krow, text="Install KiCad…", command=self.install_kicad)
        self.kicad_recheck = self._link(krow, "Check again", self.recheck_kicad)
        erow = ttk.Frame(f)
        erow.pack(fill="x", pady=(4, 0))
        self.eng_label = ttk.Label(erow, wraplength=400, justify="left", style="Muted.TLabel")
        self.eng_label.pack(side="left", fill="x", expand=True)
        self.eng_retry = self._link(erow, "Try again", lambda: threading.Thread(target=self.ctl.setup_engineering_again, daemon=True).start())

        ttk.Separator(f).pack(fill="x", pady=12)
        row = ttk.Frame(f)
        row.pack(fill="x")
        self.pause_btn = ttk.Button(row, text="Pause", command=self.toggle_pause)
        self.pause_btn.pack(side="left")
        ttk.Button(row, text="Open vx-design.com",
                   command=lambda: webbrowser.open(self.ctl.settings.site + "/projects")).pack(side="left", padx=(8, 0))
        self.update_btn = ttk.Button(row, text="Install update", command=self.ctl.install_update_now)

        opts = ttk.Frame(f)
        opts.pack(fill="x", pady=(12, 0))
        self.autostart_var = tk.BooleanVar(value=bool(core.autostart_enabled()))
        if core.autostart_enabled() is not None:
            ttk.Checkbutton(opts, text="Start VX Design when I sign in to Windows", variable=self.autostart_var,
                            command=self.toggle_autostart).pack(anchor="w")
        self.autoupdate_var = tk.BooleanVar(value=bool(self.ctl.settings.get("auto_update")))
        ttk.Checkbutton(opts, text="Install updates automatically (between design steps)", variable=self.autoupdate_var,
                        command=lambda: self.ctl.set_auto_update(bool(self.autoupdate_var.get()))).pack(anchor="w", pady=(4, 0))
        self.update_note = ttk.Label(opts, style="Muted.TLabel", wraplength=560, justify="left")
        self.update_note.pack(anchor="w", pady=(6, 0))

    # ---- refresh ---------------------------------------------------------------------------------
    def _tick(self) -> None:
        try:
            while True:
                self.calls.get_nowait()()
        except queue.Empty:
            pass
        self._ticks = getattr(self, "_ticks", 0) + 1
        if self._ticks % 4 == 0:
            self.refresh()
        self.root.after(250, self._tick)

    def refresh(self) -> None:
        s = self.ctl.snapshot()
        colour, headline, detail = core.describe(s)
        self._update_tray(colour, headline, detail)
        key = (repr(s), headline, detail)
        if key == self.last:
            return
        self.last = key
        page = "waiting" if (s["connect"] and s["connect"].get("state") != "failed") else (
            "main" if s["connected"] else "connect")
        if page != self.page:
            before = self.page
            if self.page:
                self.pages[self.page].pack_forget()
            self.pages[page].pack(fill="both", expand=True)
            self.page = page
            if before == "waiting" and page == "main":  # Connect was clicked in the browser: come back to the front
                self.show()
                self.notify("This computer is connected. It now picks up design steps from your projects.")
            elif before == "main" and page == "connect" and s["revoked"]:
                self.notify("This computer was disconnected from your VX Design account.")
        if page == "connect":
            failed = (s["connect"] or {}).get("message") if s["connect"] else ""
            self.connect_error.configure(text=failed or (
                "This computer was disconnected on vx-design.com. Connect it again to keep working." if s["revoked"] else ""))
        elif page == "waiting":
            self.code_label.configure(text=s["connect"].get("code") or "…")
        else:
            self.dot.itemconfigure(self.dot_item, fill=DOT_COLOURS[colour])
            self.headline.configure(text=headline)
            self.detail.configure(text=detail)
            recent = s["worker"]["recent"]
            self.recent.configure(text="\n".join(f"{core.task_label(r['task'])}: {r['result']} ({ago(r['at'])})"
                                                 for r in recent[:4]) or "Nothing yet. Steps appear here as they finish.")
            self._show_kicad(s)
            self.pause_btn.configure(text="Resume" if s["paused"] else "Pause")
            if bool(self.autoupdate_var.get()) != s["auto_update"]:
                self.autoupdate_var.set(s["auto_update"])
            up = s["update"]
            if up.get("available") and not s["holding_for_update"] and core.Updater.can_install():
                self.update_btn.configure(text=f"Install version {up['available']['version']}")
                self.update_btn.pack(side="left", padx=(8, 0))
            else:
                self.update_btn.pack_forget()
            self.update_note.configure(text=up.get("message") or "")
        name = (s["device_name"] or "")[:28]
        self.foot_left.configure(text=f"Connected as {name}" if s["connected"] else "Not connected")
        for w in self._disc:
            if s["connected"] and page == "main":
                w.pack(side="left", padx=(6, 0))
            else:
                w.pack_forget()

    def _show_kicad(self, s: dict) -> None:
        k = s.get("kicad")
        if not s.get("kicad_checked"):
            text, offer = "Looking for KiCad…", False
        elif k:
            text, offer = f"✓ KiCad {k['version']} is installed.", False
        else:
            text, offer = ("✗ KiCad isn't installed. It's free, and circuit, board and manufacturing steps use it. Other steps "
                           "run here without it."), True
        self.kicad_label.configure(text=text)
        e = s.get("engineering") or {}
        mark = {"ready": "✓", "installing": "…", "failed": "✗", "unsupported": "✗"}.get(e.get("state", ""), "")
        self.eng_label.configure(text=f"{mark} {e.get('message')}" if k and e.get("message") else
                                 "" if not k else "… Setting up the circuit and board tools beside KiCad.")
        if e.get("state") == "failed":
            self.eng_retry.pack(side="right")
        else:
            self.eng_retry.pack_forget()
        if offer:
            self.kicad_btn.pack(side="right")
            self.kicad_recheck.pack(side="right", padx=(0, 10))
        else:
            self.kicad_btn.pack_forget()
            self.kicad_recheck.pack_forget()

    # ---- actions ---------------------------------------------------------------------------------
    def reopen_link(self) -> None:
        c = self.ctl.snapshot().get("connect") or {}
        if c.get("url"):
            webbrowser.open(c["url"])

    def install_kicad(self) -> None:
        if not messagebox.askyesno("Install KiCad?", "KiCad is free, open-source electronics design software "
                                   "(kicad.org). Its own installer opens next and asks Windows for permission.\n\n"
                                   "Install it now?", parent=self.root):
            return
        how = core.install_kicad()
        self.kicad_label.configure(text="KiCad's installer is running. When it has finished, click Check again."
                                   if how == "winget" else "Download KiCad from the page that opened, install it, "
                                   "then click Check again.")

    def recheck_kicad(self) -> None:
        self.kicad_label.configure(text="Looking for KiCad…")
        threading.Thread(target=self.ctl.check_kicad, daemon=True).start()

    def toggle_pause(self) -> None:
        self.ctl.set_paused(not self.ctl.settings.get("paused"))

    def toggle_autostart(self) -> None:
        try:
            core.set_autostart(bool(self.autostart_var.get()))
        except OSError as e:
            messagebox.showerror("VX Design", f"Could not change the setting: {e}", parent=self.root)
        self.autostart_var.set(bool(core.autostart_enabled()))

    def check_updates(self) -> None:
        self.update_note.configure(text="Checking for updates…")
        auto = bool(self.ctl.settings.get("auto_update"))
        threading.Thread(target=lambda: self.ctl.check_for_update(install=auto), daemon=True).start()

    def disconnect(self) -> None:
        if messagebox.askyesno("Disconnect this computer?", "It stops taking design steps. You can connect it again at "
                               "any time.\n\nTo remove it from your account's list too, open Your computers on "
                               "vx-design.com.", parent=self.root):
            self.ctl.disconnect()

    # ---- window and tray -------------------------------------------------------------------------
    def show(self) -> None:
        self.root.deiconify()
        self.root.lift()
        self.root.attributes("-topmost", True)
        self.root.after(300, lambda: self.root.attributes("-topmost", False))
        self.root.focus_force()

    def hide(self) -> None:
        if not self.tray:  # nowhere to live: closing the window quits
            self.quit()
            return
        self.root.withdraw()
        if not self.ctl.settings.get("tray_tip_shown"):
            self.ctl.settings.set(tray_tip_shown=True)
            self.notify("VX Design keeps working in the background. Open it again from this icon.")

    def notify(self, message: str) -> None:
        try:
            if self.tray:
                self.tray.notify(message, "VX Design")
        except Exception:  # noqa: BLE001
            pass

    def _start_tray(self) -> None:
        try:
            import pystray
        except Exception as e:  # noqa: BLE001
            core.log(f"no tray icon: {e}")
            return
        item = pystray.MenuItem
        put = self.calls.put
        menu = pystray.Menu(
            item("Open VX Design", lambda: put(self.show), default=True),
            item(lambda _i: (self.last_tray or ("", "", ""))[1][:60], None, enabled=False),
            pystray.Menu.SEPARATOR,
            item(lambda _i: "Resume" if self.ctl.settings.get("paused") else "Pause", lambda: put(self.toggle_pause)),
            item("Open vx-design.com", lambda: webbrowser.open(self.ctl.settings.site + "/projects")),
            pystray.Menu.SEPARATOR,
            item("Quit VX Design", lambda: put(self.quit)),
        )
        try:
            self.tray = pystray.Icon("VX Design", icon.app_icon(64, "grey"), "VX Design", menu)
            self.tray.run_detached()
        except Exception as e:  # noqa: BLE001
            core.log(f"no tray icon: {e}")
            self.tray = None

    def _update_tray(self, colour: str, headline: str, detail: str) -> None:
        key = (colour, headline, detail)
        if not self.tray or key == self.last_tray:
            return
        self.last_tray = key
        try:
            self.tray.icon = icon.app_icon(64, colour)
            self.tray.title = f"VX Design: {headline}"[:120]
            self.tray.update_menu()
        except Exception:  # noqa: BLE001
            pass

    def _command(self, cmd: str):
        if cmd == "show":
            self.calls.put(self.show)
        elif cmd == "quit":
            self.calls.put(self.quit_now)
        elif cmd == "status":
            return self.ctl.snapshot()
        return None

    def quit(self) -> None:
        if self.ctl.worker.snapshot()["current"] and not messagebox.askyesno(
                "Quit VX Design?", "A design step is running. If you quit now, it goes back to the queue and carries "
                "on later, here or on another computer.\n\nQuit anyway?", parent=self.root):
            return
        self.quit_now()

    def quit_now(self) -> None:
        self.ctl.shutdown()
        try:
            if self.tray:
                self.tray.stop()
        except Exception:  # noqa: BLE001
            pass
        self.root.quit()

    def run(self) -> None:
        self.ctl.start()
        self.root.mainloop()
        try:
            self.root.destroy()
        except tk.TclError:
            pass


def run(ctl: core.Controller, inst: core.Instance, show: bool = True, after_update: bool = False) -> None:
    App(ctl, inst, show=show, after_update=after_update).run()
