#include "world/World.hpp"

#include "json.hpp"

#include <raymath.h>

#include <algorithm>
#include <array>
#include <utility>
#include <random>

namespace praha {
namespace {

using tinyjson::Value;

std::vector<Vector2> parsePoints(const Value& value) {
    const auto& coordinates = value.array();
    std::vector<Vector2> points;
    points.reserve(coordinates.size() / 2);
    for (std::size_t i = 0; i + 1 < coordinates.size(); i += 2) {
        points.push_back({
            static_cast<float>(coordinates[i].number()),
            static_cast<float>(coordinates[i + 1].number()),
        });
    }
    return points;
}

bool isHouse(const std::string& kind) {
    return kind == "house" || kind == "detached" || kind == "terrace" ||
           kind == "semidetached_house" || kind == "bungalow";
}

Color wallColorFor(const std::string& kind, std::size_t index) {
    constexpr std::array<Color, 4> houses{{
        {230, 221, 202, 255}, {220, 201, 173, 255},
        {210, 189, 160, 255}, {232, 214, 185, 255},
    }};
    constexpr std::array<Color, 5> panels{{
        {217, 211, 195, 255}, {201, 213, 221, 255}, {225, 205, 177, 255},
        {207, 216, 198, 255}, {189, 201, 214, 255},
    }};

    if (isHouse(kind)) {
        return houses[index % houses.size()];
    }
    if (kind == "industrial" || kind == "warehouse") {
        return {166, 162, 154, 255};
    }
    if (kind == "commercial" || kind == "retail" || kind == "office") {
        return {138, 154, 168, 255};
    }
    return panels[index % panels.size()];
}

Color roofColorFor(const std::string& kind, float height) {
    if (isHouse(kind)) {
        return {142, 70, 50, 255};
    }
    return height > 20.0F ? Color{78, 79, 85, 255} : Color{91, 92, 98, 255};
}

}  // namespace

void World::load(const std::string& path) {
    const Value root = tinyjson::Parser().file(path);
    width = static_cast<float>(root["world"][0].number());
    height = static_cast<float>(root["world"][1].number());

    roads.reserve(root["roads"].array().size());
    for (const Value& value : root["roads"].array()) {
        Road road;
        road.points = parsePoints(value["p"]);
        road.bounds = calculateBounds(road.points);
        road.name = value["n"].string();
        road.width = static_cast<float>(value["w"].number(6.0));
        road.roadClass = static_cast<int>(value["c"].number(5.0));
        roads.push_back(std::move(road));
    }

    areas.reserve(root["areas"].array().size());
    for (const Value& value : root["areas"].array()) {
        Area area;
        area.points = parsePoints(value["p"]);
        area.triangles = triangulate(area.points);
        area.bounds = calculateBounds(area.points);
        area.type = static_cast<int>(value["t"].number());
        areas.push_back(std::move(area));
    }

    buildings.reserve(root["buildings"].array().size());
    for (const Value& value : root["buildings"].array()) {
        Building building;
        building.points = parsePoints(value["p"]);
        building.triangles = triangulate(building.points);
        building.bounds = calculateBounds(building.points);
        building.height = static_cast<float>(value["h"].number(8.0));
        const std::string kind = value["k"].string();
        building.wallColor = wallColorFor(kind, buildings.size());
        building.roofColor = roofColorFor(kind, building.height);
        buildings.push_back(std::move(building));
    }

    for (const Value& value : root["rails"].array()) {
        MapLine rail;
        rail.points = parsePoints(value["p"]);
        rail.bounds = calculateBounds(rail.points);
        rail.width = 1.2F;
        rails.push_back(std::move(rail));
    }
    for (const Value& value : root["streams"].array()) {
        MapLine stream;
        stream.points = parsePoints(value["p"]);
        stream.bounds = calculateBounds(stream.points);
        stream.width = static_cast<float>(value["w"].number(2.0));
        streams.push_back(std::move(stream));
    }

    for (const Value& value : root["pois"].array()) {
        PointOfInterest point{
            {static_cast<float>(value["x"].number()), static_cast<float>(value["y"].number())},
            value["n"].string(),
            value["t"].string(),
        };
        if (point.type == "fuel") {
            garages.push_back({
                point.position,
                14.0F,
                point.name.empty() ? "Autoservis" : point.name,
            });
        }
        pointsOfInterest.push_back(std::move(point));
    }
    if (garages.size() < 3) {
        for (const Area& area : areas) {
            const float areaSize = (area.bounds.maxX - area.bounds.minX) *
                                   (area.bounds.maxY - area.bounds.minY);
            if (area.type == 7 && areaSize >= 1600.0F) {
                garages.push_back({
                    {(area.bounds.minX + area.bounds.maxX) / 2.0F,
                     (area.bounds.minY + area.bounds.maxY) / 2.0F},
                    14.0F,
                    "Autoservis",
                });
                if (garages.size() >= 6) break;
            }
        }
    }

    const auto& nodeCoordinates = root["graph"]["n"].array();
    nodes.resize(nodeCoordinates.size() / 2);
    for (std::size_t i = 0; i < nodes.size(); ++i) {
        nodes[i].position = {
            static_cast<float>(nodeCoordinates[i * 2].number()),
            static_cast<float>(nodeCoordinates[i * 2 + 1].number()),
        };
    }
    const auto& edges = root["graph"]["e"].array();
    for (std::size_t i = 0; i + 2 < edges.size(); i += 3) {
        const auto first = static_cast<std::size_t>(edges[i].number());
        const auto second = static_cast<std::size_t>(edges[i + 1].number());
        const int roadIndex = static_cast<int>(edges[i + 2].number());
        if (first == second || first >= nodes.size() || second >= nodes.size()) {
            continue;
        }
        nodes[first].neighbours.push_back(second);
        nodes[second].neighbours.push_back(first);
        if (nodes[first].roadIndex < 0) {
            nodes[first].roadIndex = roadIndex;
        }
        if (nodes[second].roadIndex < 0) {
            nodes[second].roadIndex = roadIndex;
        }
    }

    spawn = {width / 2.0F, height / 2.0F};
    const auto start = std::find_if(roads.begin(), roads.end(), [](const Road& road) {
        return road.name == "Petrbokova" && !road.points.empty();
    });
    if (start != roads.end()) {
        spawn = start->points[start->points.size() / 2];
    }

    for (const Road& road : roads) {
        if (road.roadClass > 5) continue;
        const float step = road.roadClass <= 3 ? 32.0F : 46.0F;
        const float offset = road.width / 2.0F + 1.2F;
        int side = 1;
        for (std::size_t i = 1; i < road.points.size(); ++i) {
            const Vector2 startPoint = road.points[i - 1];
            const Vector2 segment = Vector2Subtract(road.points[i], startPoint);
            const float length = Vector2Length(segment);
            if (length < 0.01F) continue;
            const Vector2 direction = Vector2Scale(segment, 1.0F / length);
            for (float distance = 0.0F; distance < length; distance += step) {
                streetLights.push_back({
                    startPoint.x + direction.x * distance - direction.y * offset * side,
                    startPoint.y + direction.y * distance + direction.x * offset * side,
                });
                side = -side;
            }
            if (streetLights.size() > 7000) break;
        }
        if (streetLights.size() > 7000) break;
    }

    std::mt19937 random(13013);
    for (const Area& area : areas) {
        if (area.type != 1 && area.type != 2 && area.type != 4) continue;
        if ((area.bounds.maxX - area.bounds.minX) * (area.bounds.maxY - area.bounds.minY) >
            900000.0F) continue;
        const float spacing = area.type == 1 ? 11.0F : area.type == 4 ? 15.0F : 20.0F;
        for (float y = area.bounds.minY; y < area.bounds.maxY; y += spacing) {
            for (float x = area.bounds.minX; x < area.bounds.maxX; x += spacing) {
                const Vector2 position{
                    x + static_cast<float>(random() % 10000) / 10000.0F * spacing,
                    y + static_cast<float>(random() % 10000) / 10000.0F * spacing,
                };
                if (!contains(area.points, position) || isSolid(position)) continue;
                const float unit = static_cast<float>(random() % 10000) / 10000.0F;
                trees.push_back({
                    position,
                    2.2F + unit * 2.6F,
                    4.0F + static_cast<float>(random() % 10000) / 10000.0F * 6.0F,
                    area.type == 1 ? Color{53, 86, 42, 255} : Color{69, 106, 51, 255},
                });
                if (trees.size() > 14000) break;
            }
            if (trees.size() > 14000) break;
        }
        if (trees.size() > 14000) break;
    }
}

bool World::isSolid(Vector2 point) const {
    if (point.x < 0.0F || point.y < 0.0F || point.x > width || point.y > height) {
        return true;
    }
    return std::any_of(buildings.begin(), buildings.end(), [&](const Building& building) {
        return point.x >= building.bounds.minX && point.x <= building.bounds.maxX &&
               point.y >= building.bounds.minY && point.y <= building.bounds.maxY &&
               contains(building.points, point);
    });
}

std::string World::streetNameAt(Vector2 point) const {
    float bestDistance = 60.0F;
    std::string result = "Praha 13";
    for (const Road& road : roads) {
        if (road.name.empty() || point.x < road.bounds.minX - 60.0F ||
            point.x > road.bounds.maxX + 60.0F || point.y < road.bounds.minY - 60.0F ||
            point.y > road.bounds.maxY + 60.0F) {
            continue;
        }
        for (std::size_t i = 1; i < road.points.size(); ++i) {
            const float distance = distanceToSegment(point, road.points[i - 1], road.points[i]);
            if (distance < bestDistance) {
                bestDistance = distance;
                result = road.name;
            }
        }
    }
    return result;
}

}  // namespace praha
