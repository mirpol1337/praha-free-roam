#pragma once

#include "world/Geometry.hpp"

#include <raylib.h>

#include <string>
#include <vector>

namespace praha {

struct Road {
    std::vector<Vector2> points;
    Bounds bounds;
    std::string name;
    float width = 6.0F;
    int roadClass = 5;
};

struct Area {
    std::vector<Vector2> points;
    std::vector<int> triangles;
    Bounds bounds;
    int type = 0;
};

struct Building {
    std::vector<Vector2> points;
    std::vector<int> triangles;
    Bounds bounds;
    float height = 8.0F;
    Color wallColor{190, 185, 170, 255};
    Color roofColor{88, 87, 91, 255};
};

struct PointOfInterest {
    Vector2 position{};
    std::string name;
    std::string type;
};

struct RoadNode {
    Vector2 position{};
    std::vector<std::size_t> neighbours;
    int roadIndex = -1;
};

struct Garage {
    Vector2 position{};
    float radius = 14.0F;
    std::string name = "Autoservis";
};

struct MapLine {
    std::vector<Vector2> points;
    Bounds bounds;
    float width = 1.0F;
};

struct Tree {
    Vector2 position{};
    float radius = 3.0F;
    float height = 7.0F;
    Color color{53, 86, 42, 255};
};

class World {
public:
    void load(const std::string& path);

    [[nodiscard]] bool isSolid(Vector2 point) const;
    [[nodiscard]] std::string streetNameAt(Vector2 point) const;

    float width = 1.0F;
    float height = 1.0F;
    Vector2 spawn{};
    std::vector<Road> roads;
    std::vector<Area> areas;
    std::vector<Building> buildings;
    std::vector<PointOfInterest> pointsOfInterest;
    std::vector<RoadNode> nodes;
    std::vector<Garage> garages;
    std::vector<MapLine> rails;
    std::vector<MapLine> streams;
    std::vector<Tree> trees;
    std::vector<Vector2> streetLights;
};

}  // namespace praha
