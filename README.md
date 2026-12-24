# Neo FPV 練習場

A free practice simulator for the DJI Neo 2, flown with the RC-N3 remote (or the keyboard).

**Play in the browser:** https://khlin712.github.io/fpv-simulator/

**Mac app (Apple Silicon):** [download from Releases](https://github.com/khlin712/fpv-simulator/releases/latest) — first launch: right-click the app → Open.

- Flight modes C / N / S (GPS, auto-brake) and A / M (FPV angle / acro)
- Gate races Lv1–Lv7, waypoint route, figure eight, brake and slalom drills, orbit and dolly shots
- RC-N3 over USB-C via Web Serial (Chrome or Edge on a desktop)

- Two aircraft: DJI Neo 2, and DJI FPV (27 m/s in S, about 39 m/s in M). The real DJI FPV does not work with the RC-N3; the simulator lets you practise its speed with it
- Three places: the training field, the Interlagos circuit at 1:1 with its real 43 m of relief, and the campus of National Taiwan University at 1:1 (building outlines, roads, ponds and royal palms from OpenStreetMap; fronts, old trees, lamps and parked cars modelled after how the place looks from the street). The race cars' speed can be matched to the aircraft or set to 30 / 50 / 75 / 100 % of the real pace

Keyboard: `Space` arm / land, `W S` up / down, `A D` yaw, arrow keys to fly, `Tab` settings.

The `mac-app/` folder builds a standalone Electron app for macOS (`bash mac-app/build.sh`).

Data: circuit centre line from [f1-circuits](https://github.com/bacinger/f1-circuits) (MIT, © Tomislav Bacinger), campus outlines © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL), heights from NASA SRTM via [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/), materials from [Poly Haven](https://polyhaven.com) (CC0). See `assets/CREDITS.txt`. Not affiliated with DJI, Formula 1 or National Taiwan University.


## Two players

One drives a race car, the other flies and films it, on two computers (circuit or
training field). Panel → 練習 → 雙人連線: one opens a room, the other types the
6-character code. The free public PeerJS server introduces the two computers to each
other (it sees their network addresses); after that the data goes straight between
them over WebRTC. There is no relay, so some strict networks cannot connect.
Driving: WASD / arrows, a gamepad, or a DJI remote.
