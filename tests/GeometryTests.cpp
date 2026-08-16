#include "world/Geometry.hpp"
#include "game/VehicleTypes.hpp"
#include "game/WeaponTypes.hpp"

#include <cmath>
#include <iostream>
#include <vector>

namespace {

float triangleArea(Vector2 a, Vector2 b, Vector2 c) {
    return std::abs(praha::crossProduct(a, b, c)) / 2.0F;
}

float polygonArea(const std::vector<Vector2>& polygon) {
    float twiceArea = 0.0F;
    for (std::size_t i = 0; i < polygon.size(); ++i) {
        const Vector2 a = polygon[i];
        const Vector2 b = polygon[(i + 1) % polygon.size()];
        twiceArea += a.x * b.y - b.x * a.y;
    }
    return std::abs(twiceArea) / 2.0F;
}

bool triangulationPreservesArea(const std::vector<Vector2>& polygon) {
    const std::vector<int> triangles = praha::triangulate(polygon);
    if (triangles.size() != (polygon.size() - 2) * 3) {
        return false;
    }

    float area = 0.0F;
    for (std::size_t i = 0; i < triangles.size(); i += 3) {
        area += triangleArea(
            polygon[triangles[i]],
            polygon[triangles[i + 1]],
            polygon[triangles[i + 2]]);
    }
    return std::abs(area - polygonArea(polygon)) < 1.0e-3F;
}

}  // namespace

int main() {
    const std::vector<Vector2> rectangle{
        {0.0F, 0.0F}, {4.0F, 0.0F}, {4.0F, 3.0F}, {0.0F, 3.0F},
    };
    const std::vector<Vector2> concaveBuilding{
        {0.0F, 0.0F}, {5.0F, 0.0F}, {5.0F, 2.0F},
        {2.0F, 2.0F}, {2.0F, 5.0F}, {0.0F, 5.0F},
    };

    if (!triangulationPreservesArea(rectangle)) {
        std::cerr << "rectangle triangulation failed\n";
        return 1;
    }
    if (!triangulationPreservesArea(concaveBuilding)) {
        std::cerr << "concave polygon triangulation failed\n";
        return 1;
    }
    if (!praha::contains(concaveBuilding, {1.0F, 4.0F}) ||
        praha::contains(concaveBuilding, {4.0F, 4.0F})) {
        std::cerr << "point-in-polygon test failed\n";
        return 1;
    }
    const auto& sport = praha::vehicleSpecification(praha::VehicleType::Sport);
    if (sport.name != "Kanec GT" || sport.maximumSpeed != 52.0F || sport.acceleration != 11.0F) {
        std::cerr << "sport vehicle specification does not match JavaScript\n";
        return 1;
    }
    const auto& bus = praha::vehicleSpecification(praha::VehicleType::Bus);
    if (bus.name != "Autobus 184" || bus.length != 12.0F || bus.mass != 3.6F) {
        std::cerr << "bus specification does not match JavaScript\n";
        return 1;
    }
    const auto& shotgun = praha::weaponSpecification(praha::WeaponType::Shotgun);
    if (shotgun.name != "Brokovnice" || shotgun.pellets != 7 || shotgun.fireInterval != 0.78F) {
        std::cerr << "weapon specification does not match JavaScript\n";
        return 1;
    }
    return 0;
}
