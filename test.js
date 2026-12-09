// Replays the real capture through the detector in coffee.js: node test.js
const fs = require("fs"), assert = require("assert");
const load = () => new Function(fs.readFileSync(__dirname + "/coffee.js", "utf8") + "\nreturn feed;")();
const rows = fs.readFileSync(__dirname + "/calibration.csv", "utf8").trim().split("\n").slice(1)
  .map(l => l.split(",")).map(r => ({ t: +r[0], w: +r[2] }));
const replay = samples => { const feed = load(); return samples.flatMap(s => feed(s.t, s.w)); };

assert.deepStrictEqual(replay(rows), ["on", "small", "small", "large", "off"]);

// same capture cut into actions and glued 3 s apart: no 8 s pause to separate them
const t0 = rows[0].t;
const glue = parts => {
  let t = 0;
  const out = [];
  for (const [a, b] of parts) {
    const seg = rows.filter(r => r.t - t0 >= a && r.t - t0 <= b);
    for (const r of seg) out.push({ t: t + r.t - seg[0].t, w: r.w });
    t = out[out.length - 1].t + 3;
  }
  for (let i = 0; i < 30; i++) out.push({ t: t + i * 0.5, w: 0 });
  return out;
};
const warm = [45, 82], small1 = [416, 451], small2 = [596, 629], off = [1006, 1024];
assert.deepStrictEqual(replay(glue([warm, small1, off])), ["on", "small", "off"]);
assert.deepStrictEqual(replay(glue([small1, small2])), ["small", "small"]);
// synthetic cold start (not recorded): long unbroken heating, no grind phase
const heat = [];
for (let t = 0; t < 90; t += 0.5) heat.push({ t, w: t > 1 && t < 41 ? 1450 : 0 });
assert.deepStrictEqual(replay(heat), ["on"]);
console.log("ok");
