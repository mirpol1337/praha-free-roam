#pragma once

#include <raylib.h>

#include <vector>

namespace praha {

struct Bounds {
    float minX = 1.0e9F;
    float minY = 1.0e9F;
    float maxX = -1.0e9F;
    float maxY = -1.0e9F;
};

[[nodiscard]] Bounds calculateBounds(const std::vector<Vector2>& polygon);
[[nodiscard]] bool overlaps(const Bounds& lhs, const Bounds& rhs);
[[nodiscard]] bool contains(const std::vector<Vector2>& polygon, Vector2 point);
[[nodiscard]] float distanceToSegment(Vector2 point, Vector2 start, Vector2 end);
[[nodiscard]] float crossProduct(Vector2 a, Vector2 b, Vector2 c);

// OpenStreetMap footprints may be concave. raylib draws triangles but does not
// triangulate arbitrary polygons, so this is precomputed once during map load.
[[nodiscard]] std::vector<int> triangulate(const std::vector<Vector2>& polygon);

}  // namespace praha

