# Coffee counter (Shelly Plug S Gen3)

`coffee.js` runs inside the plug. It counts small and large coffees, and how many times the machine is switched on and off.

## Install

1. In a browser on your home network, open the plug's IP address (for example http://192.168.10.120).
2. Go to **Scripts** and create a new script named `coffee`.
3. Paste the whole content of `coffee.js` and click **Save**.
4. Click **Start**.
5. Enable **Run on startup** so the script starts after a reboot.

The script console prints `event small`, `event on`, etc. about 8 s after each activity.

## Update

Open the existing script, click **Stop**, replace the code, then **Save** and **Start**.
Do not delete the script: its counters are deleted with it.

## Report

- View: `http://<plug-ip>/script/<id>/report` (for example http://192.168.10.120/script/1/report)
- After descaling the machine, add `?descaled` to that address.

`<id>` is the script number (shown in the address when you open the script on the plug).

## Configure

At the top of `coffee.js`:

- `DESCALE_EVERY`: number of coffees between descalings (200).
- `NOTIFY_URL`: address called when descaling is due. Empty means the due notice only shows in the report.

## Another coffee machine

The thresholds were measured on one machine. For another one, change the IP in `calibrate.py`, run `python3 calibrate.py`,
then `node test.js`. If the test fails, adjust the thresholds in the `feed` function.
`test.js` uses timings specific to the current recording, so adjust them after a new recording.
