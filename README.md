# Praha 13 — native raylib free roam

A native C++17/raylib GTA 2-style free-roam driving/walking game set in **Prague 13**, built on the real
street layout. No missions, no objectives — steal a car and drive.

The map is not a stylised impression of the district: every street, building footprint
and building height is imported from OpenStreetMap, so Velká Ohrada, Stodůlky, Lužiny,
Nové Butovice, Nová Ves, Třebonice and the Prokopské údolí valley are all where they
really are. You start on **Petrbokova** in Velká Ohrada.

Roughly 5.0 × 4.1 km of city: 2 470 street segments, 6 538 buildings, an 11 892-node
routing graph that the traffic actually drives on.

## Building and running

Release binaries for Linux, macOS and Windows are produced by the GitHub Actions
workflow. Keep the included `data` directory beside the executable.

To compile locally (CMake downloads raylib 5.5 during the first configure):

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel
./build/praha-free-roam
```

## Controls

| | |
|---|---|
| `W` `A` `S` `D` | move / drive (screen-relative on foot) |
| `Shift` | sprint on foot · toggle siren in a police car |
| `F` / `Enter` | get in / out of a vehicle |
| `Space` | shoot on foot · handbrake in a car |
| Mouse wheel | zoom |
| `Tab` / `M` | full map |
| `P` / `Esc` | pause |
| `+` `-` | zoom |

Everything is silent — the game has no audio at all.

## What's in it

- Native isometric rendering of the complete street, land-use, and 3D building data.
- Walking, sprinting, vehicle entry/exit, driving, collisions, and handbraking.
- Civilian vehicles placed on the real roads, with lightweight road-following traffic.
- HUD with health, money, wanted level, clock, speed, and nearest real street name.
- Full-district map, pause/menu states, resizeable window, and camera zoom.

The former browser prototype remains in `index.html`, `js`, and `css` as reference;
the supported desktop implementation lives in `src`.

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

## Native layout

```
CMakeLists.txt      cross-platform native build
src/main.cpp        application lifecycle and mode transitions
src/game/           gameplay state, simulation, and entity definitions
src/rendering/      raylib isometric renderer, HUD, minimap, and fonts
src/world/          map model, loader, collision geometry, and triangulation
src/json.hpp        small dependency-free JSON reader
tests/              geometry and concave-polygon tests
data/prague13.json  runtime OpenStreetMap-derived map
.github/workflows/  Linux, Windows and universal macOS builds
tools/              map build pipeline
```

## Attribution

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors,
licensed under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/).
`data/prague13.json` is a derived database and carries the same licence.

This is a fan project and is not affiliated with Rockstar Games.
