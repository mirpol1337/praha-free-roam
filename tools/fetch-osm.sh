#!/usr/bin/env bash
# Re-download the raw OpenStreetMap extract the game map is built from.
# Usage:  tools/fetch-osm.sh [outdir]      then:  python3 tools/build-map.py data/prague13.json
set -euo pipefail

OUT="${1:-$(dirname "$0")/osm}"
BBOX="50.0230,14.2950,50.0600,14.3650"     # Prague 13: Stodůlky → Nové Butovice
API="https://overpass-api.de/api/interpreter"
mkdir -p "$OUT"

echo "→ roads"
curl -s -m 240 -X POST "$API" --data-urlencode "data=[out:json][timeout:230];
( way[\"highway\"~\"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|service|pedestrian)\$\"]($BBOX); );
out geom;" -o "$OUT/roads.json"

echo "→ buildings"
curl -s -m 300 -X POST "$API" --data-urlencode "data=[out:json][timeout:290];
( way[\"building\"]($BBOX); );
out geom;" -o "$OUT/buildings.json"

echo "→ landuse, water, rail"
curl -s -m 240 -X POST "$API" --data-urlencode "data=[out:json][timeout:230];
(
 way[\"landuse\"]($BBOX);
 way[\"leisure\"~\"^(park|garden|pitch|playground|sports_centre|golf_course|nature_reserve|stadium)\$\"]($BBOX);
 way[\"natural\"~\"^(wood|scrub|water|grassland|heath|wetland)\$\"]($BBOX);
 way[\"waterway\"]($BBOX);
 way[\"railway\"~\"^(rail|light_rail|subway|tram)\$\"]($BBOX);
 way[\"amenity\"~\"^(parking|school|hospital)\$\"]($BBOX);
);
out geom;" -o "$OUT/areas.json"

echo "→ places, stations, fuel, police, medical"
curl -s -m 180 -X POST "$API" --data-urlencode "data=[out:json][timeout:170];
(
 node[\"place\"~\"^(suburb|quarter|neighbourhood|village|town|locality)\$\"]($BBOX);
 node[\"railway\"=\"station\"]($BBOX);
 node[\"public_transport\"=\"station\"]($BBOX);
 node[\"amenity\"=\"fuel\"]($BBOX);
 node[\"amenity\"=\"police\"]($BBOX);
 node[\"amenity\"~\"^(hospital|clinic|doctors)\$\"]($BBOX);
 way[\"amenity\"=\"fuel\"]($BBOX);
 way[\"amenity\"=\"police\"]($BBOX);
 way[\"amenity\"~\"^(hospital|clinic|doctors)\$\"]($BBOX);
);
out center;" -o "$OUT/pois.json"

echo "done — raw data in $OUT"
echo "next: python3 $(dirname "$0")/build-map.py data/prague13.json"
