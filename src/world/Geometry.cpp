#include "world/Geometry.hpp"

#include <raymath.h>

#include <algorithm>
#include <cmath>
#include <numeric>

namespace praha {
namespace {

constexpr float kEpsilon = 1.0e-4F;

bool isStrictlyInsideTriangle(
    Vector2 point,
    Vector2 a,
    Vector2 b,
    Vector2 c,
    float winding) {
    return crossProduct(a, b, point) * winding > kEpsilon &&
           crossProduct(b, c, point) * winding > kEpsilon &&
           crossProduct(c, a, point) * winding > kEpsilon;
}

}  // namespace

Bounds calculateBounds(const std::vector<Vector2>& polygon) {
    Bounds bounds;
    for (const Vector2 point : polygon) {
        bounds.minX = std::min(bounds.minX, point.x);
        bounds.minY = std::min(bounds.minY, point.y);
        bounds.maxX = std::max(bounds.maxX, point.x);
        bounds.maxY = std::max(bounds.maxY, point.y);
    }
    return bounds;
}

bool overlaps(const Bounds& lhs, const Bounds& rhs) {
    return lhs.maxX >= rhs.minX && lhs.minX <= rhs.maxX &&
           lhs.maxY >= rhs.minY && lhs.minY <= rhs.maxY;
}

bool contains(const std::vector<Vector2>& polygon, Vector2 point) {
    if (polygon.size() < 3) {
        return false;
    }

    bool inside = false;
    for (std::size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++) {
        const Vector2 a = polygon[i];
        const Vector2 b = polygon[j];
        const bool crossesScanline = (a.y > point.y) != (b.y > point.y);
        if (crossesScanline &&
            point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) {
            inside = !inside;
        }
    }
    return inside;
}

float distanceToSegment(Vector2 point, Vector2 start, Vector2 end) {
    const Vector2 segment = Vector2Subtract(end, start);
    const float lengthSquared = Vector2LengthSqr(segment);
    const float t = lengthSquared > 0.0F
        ? std::clamp(
              Vector2DotProduct(Vector2Subtract(point, start), segment) / lengthSquared,
              0.0F,
              1.0F)
        : 0.0F;
    return Vector2Distance(point, Vector2Add(start, Vector2Scale(segment, t)));
}

float crossProduct(Vector2 a, Vector2 b, Vector2 c) {
    return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

std::vector<int> triangulate(const std::vector<Vector2>& polygon) {
    std::vector<int> triangles;
    if (polygon.size() < 3) {
        return triangles;
    }

    std::vector<int> remaining;
    remaining.reserve(polygon.size());
    for (std::size_t i = 0; i < polygon.size(); ++i) {
        if (remaining.empty() ||
            Vector2DistanceSqr(polygon[i], polygon[remaining.back()]) > kEpsilon) {
            remaining.push_back(static_cast<int>(i));
        }
    }
    if (remaining.size() > 2 &&
        Vector2DistanceSqr(polygon[remaining.front()], polygon[remaining.back()]) < kEpsilon) {
        remaining.pop_back();
    }

    float signedArea = 0.0F;
    for (std::size_t i = 0; i < remaining.size(); ++i) {
        const Vector2 a = polygon[remaining[i]];
        const Vector2 b = polygon[remaining[(i + 1) % remaining.size()]];
        signedArea += a.x * b.y - b.x * a.y;
    }
    const float winding = signedArea >= 0.0F ? 1.0F : -1.0F;

    int guard = static_cast<int>(remaining.size() * remaining.size());
    while (remaining.size() > 3 && guard-- > 0) {
        bool clippedEar = false;
        for (std::size_t i = 0; i < remaining.size(); ++i) {
            const int previous = remaining[(i + remaining.size() - 1) % remaining.size()];
            const int current = remaining[i];
            const int next = remaining[(i + 1) % remaining.size()];

            if (crossProduct(polygon[previous], polygon[current], polygon[next]) * winding <= kEpsilon) {
                continue;
            }

            const bool containsVertex = std::any_of(
                remaining.begin(),
                remaining.end(),
                [&](int candidate) {
                    return candidate != previous && candidate != current && candidate != next &&
                           isStrictlyInsideTriangle(
                               polygon[candidate],
                               polygon[previous],
                               polygon[current],
                               polygon[next],
                               winding);
                });
            if (containsVertex) {
                continue;
            }

            triangles.insert(triangles.end(), {previous, current, next});
            remaining.erase(remaining.begin() + static_cast<std::ptrdiff_t>(i));
            clippedEar = true;
            break;
        }
        if (!clippedEar) {
            break;
        }
    }

    if (remaining.size() == 3) {
        triangles.insert(triangles.end(), remaining.begin(), remaining.end());
    }
    return triangles;
}

}  // namespace praha

