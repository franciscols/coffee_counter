// Coffee counter for a Shelly plug. It runs on the plug and counts small coffees,
// large coffees and machine switch-ons / switch-offs, per week and per month.
//
// How it works, in short:
//   1. Every 0.5 s the plug reads the power (watts) the machine uses.
//   2. feed() looks at that stream of numbers and spots what the machine did.
//   3. record() adds each finding to counters saved on the plug.
//   4. The report page prints the counters.
//
// Report: http://<plug>/script/<id>/report    After descaling: add ?descaled

// ---------- Settings you may change ----------
let DESCALE_EVERY = 200; // coffees between descalings
let NOTIFY_URL = "";     // address called when descaling is due. Empty = only the report shows it

// ---------- What each activity looks like in watts ----------
// Measured on one machine, see calibration.csv. Change them if you use another machine.
//
//   Coffee:   grind phase (100-200 W) -> a long unbroken run of heating (above 1000 W)
//             Small coffee ~12 s of heating, large ~25 s (it dips briefly in the middle).
//   Switch-on: the cold machine heats up in many short bursts (a few seconds each).
//   Switch-off: about 50 W for several seconds (rinse pump).
let IDLE_W = 15;               // above this the machine is doing something
let HEATING_W = 1000;          // above this the boiler is heating
let GRIND_MIN_W = 100;
let GRIND_MAX_W = 200;
let GRIND_MIN_S = 1.5;         // seconds in the grind range to count as a grind phase
let RINSE_MIN_W = 40;
let RINSE_MAX_W = 60;
let RINSE_MIN_S = 4;           // seconds in the rinse range to count as a switch-off

let ACTIVITY_ENDS_AFTER_S = 8; // this long at idle = the activity block is finished
let COFFEE_MIN_HEAT_S = 8;     // one unbroken heating run this long may be a coffee
let GRIND_TO_HEAT_MAX_S = 20;  // ...if it starts this soon after a grind phase
let SAME_COFFEE_GAP_S = 8;     // heating runs closer than this belong to the same coffee
let LARGE_MIN_HEAT_S = 22;     // total heating from this up = large. In doubt it is small
let WARMUP_MIN_HEAT_S = 10;    // heating that is not a coffee, this long in total = switch-on

// ---------- Detecting events ----------
// One "activity block" starts when the power leaves idle and ends after
// ACTIVITY_ENDS_AFTER_S seconds at idle. It can hold a switch-on, one or more
// coffees and a switch-off, when they follow closely.
// block is null while the machine is idle.
let block = null;

// Shelly's script engine may lack push() and sort(), so we add to arrays by index.
function append(list, item) {
  list[list.length] = item;
}

function newBlock(now) {
  return {
    lastActiveAt: now,      // last time the power was above IDLE_W
    lastSampleAt: now,
    heatSeconds: 0,         // length so far of the current unbroken heating run
    heatStartedAt: 0,
    coffeeHeatSeconds: [],  // one entry per coffee found: its total heating time
    lastCoffeeHeatEndedAt: 0,
    grindSeconds: 0,        // length so far of the current time in the grind range
    lastGrindAt: -99,       // when a grind phase was last seen (-99 = never)
    warmupHeatSeconds: 0,   // heating that did not belong to a coffee
    rinseSeconds: 0,        // length so far of the current time in the rinse range
    sawRinse: false
  };
}

// Called when an unbroken heating run ends. Decide: part of a coffee, or warm-up?
function endHeatingRun() {
  let startedAfterGrind = block.heatStartedAt - block.lastGrindAt < GRIND_TO_HEAT_MAX_S;
  let continuesLastCoffee = block.coffeeHeatSeconds.length > 0 &&
    block.heatStartedAt - block.lastCoffeeHeatEndedAt < SAME_COFFEE_GAP_S;

  // A cold warm-up also heats for a long time, but it has no grind phase before it.
  let isCoffee = block.heatSeconds >= COFFEE_MIN_HEAT_S && (startedAfterGrind || continuesLastCoffee);

  if (isCoffee) {
    if (continuesLastCoffee) {
      block.coffeeHeatSeconds[block.coffeeHeatSeconds.length - 1] += block.heatSeconds;
    } else {
      append(block.coffeeHeatSeconds, block.heatSeconds);
    }
    block.lastCoffeeHeatEndedAt = block.heatStartedAt + block.heatSeconds;
    block.lastGrindAt = -99; // one grind phase pays for one coffee only
  } else {
    block.warmupHeatSeconds += block.heatSeconds;
  }
  block.heatSeconds = 0;
}

// What did the machine do in a finished block? Returns a list like ["on", "small", "off"].
function eventsOf(b) {
  let events = [];
  if (b.warmupHeatSeconds >= WARMUP_MIN_HEAT_S) append(events, "on");
  for (let i = 0; i < b.coffeeHeatSeconds.length; i++) {
    append(events, b.coffeeHeatSeconds[i] >= LARGE_MIN_HEAT_S ? "large" : "small");
  }
  // shortcut: the switch-off signature was seen only once, retune if offs are missed
  if (b.sawRinse) append(events, "off");
  return events;
}

// Give it one reading: time in seconds and power in watts.
// Returns the events of a block that just finished, otherwise an empty list.
function feed(now, watts) {
  if (block === null) {
    if (watts > IDLE_W) block = newBlock(now);
    return [];
  }

  let elapsed = now - block.lastSampleAt;
  block.lastSampleAt = now;

  // Heating: measure the unbroken run, close it when heating stops.
  if (watts > HEATING_W) {
    if (block.heatSeconds === 0) block.heatStartedAt = now - elapsed;
    block.heatSeconds += elapsed;
  } else {
    endHeatingRun();
  }

  // Grind phase: remember when we last saw a long enough time in the grind range.
  let inGrindRange = watts >= GRIND_MIN_W && watts <= GRIND_MAX_W;
  block.grindSeconds = inGrindRange ? block.grindSeconds + elapsed : 0;
  if (block.grindSeconds >= GRIND_MIN_S) block.lastGrindAt = now;

  // Rinse: the switch-off signature.
  let inRinseRange = watts >= RINSE_MIN_W && watts <= RINSE_MAX_W;
  block.rinseSeconds = inRinseRange ? block.rinseSeconds + elapsed : 0;
  if (block.rinseSeconds >= RINSE_MIN_S) block.sawRinse = true;

  if (watts > IDLE_W) block.lastActiveAt = now;

  // Still active: wait for more readings.
  if (now - block.lastActiveAt < ACTIVITY_ENDS_AFTER_S) return [];

  let events = eventsOf(block);
  block = null;
  return events;
}

// ---------- Saving counters ----------
// Counters are saved on the plug, in "weeks" and "months". Each holds one row per period:
//   "2026-12-07": [small, large, on, off]      (the week is named by its Monday)
//   "2026-12":    [small, large, on, off]
// Plus two plain numbers: "total" coffees and "descale" (coffees since the last descaling).
let KINDS = ["small", "large", "on", "off"]; // order of the numbers in a row
let FIRST_NON_COFFEE = 2;                    // "on" and "off" are not coffees

function pad(n) {
  return (n < 10 ? "0" : "") + n;
}

function dateText(d) {
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
}

function sortedKeys(object) {
  let keys = [];
  for (let key in object) {
    // insertion sort: put the key before the larger ones
    let i = keys.length;
    while (i > 0 && keys[i - 1] > key) {
      keys[i] = keys[i - 1];
      i--;
    }
    keys[i] = key;
  }
  return keys;
}

function load(name, fallback) {
  return JSON.parse(Script.storage.getItem(name) || fallback);
}

function save(name, value) {
  Script.storage.setItem(name, JSON.stringify(value));
}

// Add 1 to one number of a period's row, and keep only the newest "keep" periods.
function countIn(name, period, kindIndex, keep) {
  let rows = load(name, "{}");
  if (!rows[period]) rows[period] = [0, 0, 0, 0];
  rows[period][kindIndex]++;

  let periods = sortedKeys(rows);
  for (let i = 0; i < periods.length - keep; i++) delete rows[periods[i]];
  save(name, rows);
}

function record(kind) {
  let now = new Date();
  if (now.getFullYear() < 2026) {
    print("clock not set, lost event", kind);
    return;
  }

  let kindIndex = KINDS.indexOf(kind);
  let daysSinceMonday = (now.getDay() + 6) % 7; // getDay(): Sunday = 0
  let monday = new Date(now.getTime() - daysSinceMonday * 86400000);
  countIn("weeks", dateText(monday), kindIndex, 12);
  countIn("months", dateText(now).slice(0, 7), kindIndex, 12);
  print("event", kind);

  if (kindIndex >= FIRST_NON_COFFEE) return;

  save("total", load("total", "0") + 1);
  let sinceDescale = load("descale", "0") + 1;
  save("descale", sinceDescale);
  if (sinceDescale === DESCALE_EVERY && NOTIFY_URL) {
    Shelly.call("HTTP.GET", { url: NOTIFY_URL });
  }
}

// ---------- Report ----------
function table(title, name) {
  let rows = load(name, "{}");
  let periods = sortedKeys(rows);
  let text = title + "\n";
  for (let i = periods.length - 1; i >= 0; i--) { // newest first
    let r = rows[periods[i]];
    text += periods[i] + "  coffees " + (r[0] + r[1]) + " (small " + r[0] + ", large " + r[1] +
      ")  on " + r[2] + "  off " + r[3] + "\n";
  }
  return text;
}

function reportText() {
  let sinceDescale = load("descale", "0");
  let text = "Total coffees: " + load("total", "0") + "\n" +
    "Since descale: " + sinceDescale + "/" + DESCALE_EVERY;
  if (sinceDescale >= DESCALE_EVERY) text += "  DESCALE NOW";
  return text + "\n\n" + table("Week (Monday)", "weeks") + "\n" + table("Month", "months");
}

// ---------- Start (only on the plug; test.js loads this file without it) ----------
if (typeof Shelly !== "undefined") {
  Timer.set(500, true, function () {
    let status = Shelly.getComponentStatus("switch", 0);
    let events = feed(Shelly.getUptimeMs() / 1000, status.apower);
    for (let i = 0; i < events.length; i++) record(events[i]);
  });

  HTTPServer.registerEndpoint("report", function (request, response) {
    if (request.query === "descaled") save("descale", 0);
    response.code = 200;
    response.headers = [["Content-Type", "text/plain"]];
    response.body = reportText();
    response.send();
  });
}
