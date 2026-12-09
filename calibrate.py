#!/usr/bin/env python3
"""One-time guided capture of the coffee machine's power signature. Reads the plug only."""
import csv, json, sys, threading, time, urllib.request

URL = "http://192.168.10.120/rpc/Switch.GetStatus?id=0"
OUT = "calibration.csv"
STEPS = [
    ("off", "Leave the machine OFF and do not touch it for 1 minute."),
    ("turn_on", "Turn the machine ON. Wait until it is ready (light stops blinking)."),
    ("idle_on", "Leave it ON and untouched for 5 minutes (shows the reheat pulses)."),
    ("small_1", "Make a SMALL coffee. Wait until it finishes."),
    ("rest_1", "Wait 2 minutes."),
    ("small_2", "Make another SMALL coffee (or just run water, same button)."),
    ("rest_2", "Wait 2 minutes."),
    ("large", "Make a LARGE coffee. If you never make one, press Enter twice now."),
    ("rest_3", "Wait 2 minutes."),
    ("turn_off", "Turn the machine OFF. Wait 30 seconds."),
]

step, done = "start", False


def record():
    with open(OUT, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["time", "step", "watts", "total_wh", "output"])
        while not done:
            try:
                with urllib.request.urlopen(URL, timeout=3) as r:
                    s = json.load(r)
                w.writerow([f"{time.time():.1f}", step, s["apower"], s["aenergy"]["total"], s["output"]])
                f.flush()
                print(f"\r[{s['apower']:7.1f} W] ", end="", file=sys.stderr, flush=True)
            except OSError as e:
                print(f"\nread failed: {e}", file=sys.stderr)
            time.sleep(0.5)


t = threading.Thread(target=record, daemon=True)
t.start()
try:
    for i, (name, text) in enumerate(STEPS, 1):
        input(f"\n{i}/{len(STEPS)} {text}\n   Press Enter to START this step.")
        step = name
        input("   Press Enter when the step is DONE.")
        step = "between"
finally:
    done = True
    t.join()
    print(f"\nSaved {OUT}")
