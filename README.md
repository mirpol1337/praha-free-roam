# Praha 13 — isometric free roam

A GTA 2-style free-roam driving/walking game set in **Prague 13**, built on the real
street layout. No missions, no objectives — steal a car and drive.

The map is not a stylised impression of the district: every street, building footprint
and building height is imported from OpenStreetMap, so Velká Ohrada, Stodůlky, Lužiny,
Nové Butovice, Nová Ves, Třebonice and the Prokopské údolí valley are all where they
really are. You start on **Petrbokova** in Velká Ohrada.

Roughly 5.0 × 4.1 km of city: 2 470 street segments, 6 538 buildings, an 11 892-node
routing graph that the traffic actually drives on.

## Running it

**Unzip it and double-click `index.html`.** That's it — no install, no server, no
internet. It runs in any modern browser (Chrome, Edge, Firefox, Safari).

The map ships as `data/prague13.js`, loaded as a plain script, precisely so the game
works straight off the filesystem. If you'd rather serve it over HTTP:

```bash
python3 -m http.server 8137 --directory gta-prague13
```

Then open <http://localhost:8137>.

## Controls

| | |
|---|---|
| `W` `A` `S` `D` | move / drive (screen-relative on foot) |
| `Shift` | sprint on foot · toggle siren in a police car |
| `F` / `Enter` | get in / out of a vehicle |
| `Space` | shoot on foot · handbrake in a car |
| Mouse | aim (click to fire) |
| `Q` `E` | switch weapon |
| `H` | horn |
| `Tab` / `M` | full map |
| `P` / `Esc` | pause |
| `+` `-` | zoom |

Everything is silent — the game has no audio at all.

## What's in it

- **Driving model** with per-vehicle mass, grip, drag and a handbrake that breaks
  traction. Top speeds and 0–100 times are tuned per vehicle (Trabant 76 km/h,
  Octavia-alike 116 km/h in 7.2 s, sports car 182 km/h in 3.0 s).
- **Traffic** follows the real road graph, keeps to the right-hand lane, yields to
  whatever is in front, and reroutes when it gets stuck.
- **Pedestrians** wander, panic at gunfire and flee from speeding cars.
- **Wanted level** 0–5 stars. Crimes you commit raise it; traffic accidents you had
  nothing to do with do not. Police cars ram you, officers on foot shoot and can bust
  you. Heat decays if you stay clean.
- **Autoservis** (the real fuel stations on the map) repairs, resprays and clears your
  wanted level for a fee.
- **Day/night cycle** over 12 real minutes, with street lights, lit windows and
  headlights.
- Health, armour, cash, weapon pickups; `WASTED` and `BUSTED` drop you at whichever
  real polyclinic or police station is **nearest to where you went down** — Prague 13
  has no hospital proper, so its polyclinics (Poliklinika Praha 13, Poliklinika
  Stodůlky, Poliklinika Hůrka) stand in. Both are marked on the full map.

## Rebuilding the map

```bash
tools/fetch-osm.sh                          # re-download the Overpass extract
python3 tools/build-map.py data/prague13.json
```

Edit the `BBOX` in both scripts to move the playable area somewhere else — the game
reads the world size straight out of the generated file, so any bounding box works.

`build-map.py` projects lat/lon to local metres (north = −y), classifies roads and
buildings, derives building heights from `building:levels` / `height` tags (falling
back to a per-type default), and emits the routing graph from the real OSM way
topology.

## Layout

```
index.html          markup + HUD
css/style.css
js/util.js          maths helpers, seeded RNG
js/map.js           loads the OSM map, collision grid, spatial index, routing graph
js/input.js         keyboard + mouse
js/entities.js      Vehicle / Ped / Bullet / Particle / Player
js/render.js        isometric renderer
js/game.js          game loop, AI, wanted level, spawning, HUD
data/prague13.js    the generated map, preloaded as a script (~2 MB)
data/prague13.json  same data as JSON, for the tooling
tools/              map build pipeline
```

## Attribution

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors,
licensed under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/).
`data/prague13.json` is a derived database and carries the same licence.

This is a fan project and is not affiliated with Rockstar Games.
