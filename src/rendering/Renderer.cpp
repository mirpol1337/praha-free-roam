#include "rendering/Renderer.hpp"

#include <raymath.h>

#include <algorithm>
#include <array>
#include <cmath>

namespace praha {
namespace {

constexpr float kIsometricRotation = 0.70710678F;
constexpr float kIsometricTilt = 0.52F;
constexpr float kHeightScale = 0.78F;

Color areaColor(int type) {
    constexpr std::array<Color, 11> colors{{
        {78, 92, 60, 255}, {55, 91, 53, 255}, {48, 105, 65, 255},
        {37, 86, 115, 255}, {75, 81, 68, 255}, {54, 91, 59, 255},
        {65, 73, 68, 255}, {68, 71, 78, 255}, {75, 74, 72, 255},
        {67, 72, 63, 255}, {74, 83, 64, 255},
    }};
    return colors[static_cast<std::size_t>(std::clamp(type, 0, 10))];
}

Font loadInterfaceFont(bool& ownsFont) {
#if defined(_WIN32)
    constexpr std::array candidates{
        "C:/Windows/Fonts/segoeui.ttf",
        "C:/Windows/Fonts/arial.ttf",
    };
#elif defined(__APPLE__)
    constexpr std::array candidates{
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/System/Library/Fonts/Supplemental/Verdana.ttf",
    };
#else
    constexpr std::array candidates{
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf",
    };
#endif

    std::vector<int> glyphs;
    for (int codepoint = 32; codepoint <= 255; ++codepoint) {
        glyphs.push_back(codepoint);
    }
    constexpr std::array additionalGlyphs{
        268, 270, 282, 327, 344, 352, 356, 366, 381,
        269, 271, 283, 328, 345, 353, 357, 367, 382,
        9733, 9734,
    };
    glyphs.insert(glyphs.end(), additionalGlyphs.begin(), additionalGlyphs.end());

    for (const char* path : candidates) {
        if (!FileExists(path)) {
            continue;
        }
        Font font = LoadFontEx(path, 48, glyphs.data(), static_cast<int>(glyphs.size()));
        if (IsFontValid(font)) {
            SetTextureFilter(font.texture, TEXTURE_FILTER_BILINEAR);
            ownsFont = true;
            return font;
        }
    }
    return GetFontDefault();
}

}  // namespace

Renderer::Renderer() : font_(loadInterfaceFont(ownsFont_)) {}

void Renderer::shutdown() {
    if (ownsFont_) {
        UnloadFont(font_);
        ownsFont_ = false;
    }
}

void Renderer::draw(const Game& game) const {
    switch (game.mode()) {
        case GameMode::Menu:
            drawMenu();
            return;
        case GameMode::Map:
            drawFullMap(game);
            return;
        case GameMode::Playing:
        case GameMode::Paused:
            drawWorld(game);
            drawHud(game);
            if (game.mode() == GameMode::Paused) {
                drawPause();
            }
            return;
    }
}

Vector2 Renderer::project(const Game& game, Vector2 world, float height) const {
    const Vector2 camera = game.cameraPosition();
    const float zoom = game.zoom();
    return {
        (world.x - world.y) * kIsometricRotation * zoom + GetScreenWidth() / 2.0F -
            (camera.x - camera.y) * kIsometricRotation * zoom,
        (world.x + world.y) * kIsometricRotation * kIsometricTilt * zoom -
            height * kHeightScale * zoom + GetScreenHeight() / 2.0F -
            (camera.x + camera.y) * kIsometricRotation * kIsometricTilt * zoom,
    };
}

Vector2 Renderer::screenToWorld(const Game& game, Vector2 screen) const {
    const Vector2 camera = game.cameraPosition();
    const float zoom = game.zoom();
    const float projectedX = (screen.x - GetScreenWidth() / 2.0F) / zoom +
                             (camera.x - camera.y) * kIsometricRotation;
    const float projectedY = (screen.y - GetScreenHeight() / 2.0F) / zoom +
                             (camera.x + camera.y) * kIsometricRotation * kIsometricTilt;
    const float rotatedX = projectedX / kIsometricRotation;
    const float rotatedY = projectedY / (kIsometricRotation * kIsometricTilt);
    return {(rotatedX + rotatedY) / 2.0F, (rotatedY - rotatedX) / 2.0F};
}

Bounds Renderer::visibleBounds(const Game& game) const {
    constexpr float padding = 80.0F;
    const std::array corners{
        Vector2{0.0F, 0.0F},
        Vector2{static_cast<float>(GetScreenWidth()), 0.0F},
        Vector2{0.0F, static_cast<float>(GetScreenHeight())},
        Vector2{static_cast<float>(GetScreenWidth()), static_cast<float>(GetScreenHeight())},
    };
    Bounds result;
    for (const Vector2 corner : corners) {
        const Vector2 point = screenToWorld(game, corner);
        result.minX = std::min(result.minX, point.x - padding);
        result.minY = std::min(result.minY, point.y - padding);
        result.maxX = std::max(result.maxX, point.x + padding);
        result.maxY = std::max(result.maxY, point.y + padding);
    }
    return result;
}

void Renderer::drawWorld(const Game& game) const {
    ClearBackground({21, 24, 32, 255});
    const Bounds visible = visibleBounds(game);
    const World& world = game.world();

    const std::vector<Vector2> ground{
        {0.0F, 0.0F}, {world.width, 0.0F},
        {world.width, world.height}, {0.0F, world.height},
    };
    drawConvexPolygon(game, ground, {78, 92, 60, 255});

    for (const Area& area : world.areas) {
        if (overlaps(area.bounds, visible)) {
            drawPolygon(game, area.points, area.triangles, areaColor(area.type));
        }
    }
    for (const MapLine& stream : world.streams) {
        if (!overlaps(stream.bounds, visible)) continue;
        for (std::size_t i = 1; i < stream.points.size(); ++i) {
            DrawLineEx(
                project(game, stream.points[i - 1]),
                project(game, stream.points[i]),
                stream.width * game.zoom(),
                {43, 90, 118, 255});
        }
    }
    drawRoads(game, visible);
    for (const MapLine& rail : world.rails) {
        if (!overlaps(rail.bounds, visible)) continue;
        for (std::size_t i = 1; i < rail.points.size(); ++i) {
            DrawLineEx(
                project(game, rail.points[i - 1], 0.08F),
                project(game, rail.points[i], 0.08F),
                std::max(2.0F, game.zoom() * 0.65F),
                {104, 112, 120, 255});
        }
    }
    drawTrees(game, visible);
    drawBuildings(game, visible);

    for (const Pickup& pickup : game.pickups()) {
        if (pickup.cooldown <= 0.0F) {
            drawPickup(game, pickup);
        }
    }
    for (const Vehicle& vehicle : game.vehicles()) {
        drawVehicle(game, vehicle);
    }
    for (const Pedestrian& pedestrian : game.pedestrians()) {
        drawPedestrian(game, pedestrian);
    }
    for (const Bullet& bullet : game.bullets()) {
        DrawCircleV(
            project(game, bullet.position, 0.7F),
            std::max(2.0F, game.zoom() * 0.18F),
            GOLD);
    }
    for (const Particle& particle : game.particles()) {
        const float alpha = particle.maximumLifetime > 0.0F
            ? std::clamp(particle.lifetime / particle.maximumLifetime, 0.0F, 1.0F)
            : 0.0F;
        DrawCircleV(
            project(game, particle.position, particle.height),
            std::max(1.0F, particle.size * game.zoom()),
            Fade(particle.color, alpha));
    }
    if (game.currentVehicle() == nullptr) {
        drawPlayer(game);
    }
    for (const Garage& garage : world.garages) {
        if (Vector2DistanceSqr(garage.position, game.cameraPosition()) < 40000.0F) {
            const Vector2 position = project(game, garage.position, 0.15F);
            DrawCircleLines(
                static_cast<int>(position.x),
                static_cast<int>(position.y),
                game.zoom() * garage.radius,
                GOLD);
            drawText("AUTOSERVIS", position.x - 45.0F, position.y - 18.0F, 13.0F, GOLD);
        }
    }

    const float hour = game.clock() / 3600.0F;
    float nightFactor = 0.0F;
    if (hour < 5.5F || hour > 20.5F) nightFactor = 1.0F;
    else if (hour < 7.0F) nightFactor = (7.0F - hour) / 1.5F;
    else if (hour > 19.0F) nightFactor = (hour - 19.0F) / 1.5F;
    if (nightFactor > 0.0F) {
        DrawRectangle(
            0,
            0,
            GetScreenWidth(),
            GetScreenHeight(),
            {10, 18, 38, static_cast<unsigned char>(115.0F * nightFactor)});
        for (const Vector2 light : world.streetLights) {
            if (Vector2DistanceSqr(light, game.cameraPosition()) > 160.0F * 160.0F) continue;
            const Vector2 screen = project(game, light, 3.8F);
            DrawCircleGradient(
                static_cast<int>(screen.x), static_cast<int>(screen.y),
                game.zoom() * 3.2F,
                {255, 225, 150, static_cast<unsigned char>(120.0F * nightFactor)},
                BLANK);
            DrawCircleV(screen, std::max(1.5F, game.zoom() * 0.12F), {255, 235, 180, 255});
        }
    }
}

void Renderer::drawTrees(const Game& game, const Bounds& visible) const {
    for (const Tree& tree : game.world().trees) {
        if (tree.position.x < visible.minX || tree.position.x > visible.maxX ||
            tree.position.y < visible.minY || tree.position.y > visible.maxY) {
            continue;
        }
        const Vector2 base = project(game, tree.position);
        const Vector2 crown = project(game, tree.position, tree.height);
        const float radius = tree.radius * game.zoom();
        DrawEllipse(
            static_cast<int>(base.x + radius * 0.5F),
            static_cast<int>(base.y + radius * 0.3F),
            radius * 0.9F,
            radius * 0.9F * kIsometricTilt,
            {0, 0, 0, 55});
        DrawLineEx(base, {crown.x, crown.y + radius * 0.5F},
                   std::max(1.0F, tree.radius * 0.28F * game.zoom()), {74, 56, 38, 255});
        DrawCircleV(crown, radius, tree.color);
        DrawCircleV(
            {crown.x - radius * 0.28F, crown.y - radius * 0.3F},
            radius * 0.55F,
            ColorBrightness(tree.color, 0.18F));
    }
}

void Renderer::drawRoads(const Game& game, const Bounds& visible) const {
    for (const Road& road : game.world().roads) {
        if (!overlaps(road.bounds, visible)) {
            continue;
        }
        constexpr Color edge{125, 129, 137, 255};
        constexpr Color asphalt{65, 68, 75, 255};
        for (std::size_t i = 1; i < road.points.size(); ++i) {
            const Vector2 start = project(game, road.points[i - 1]);
            const Vector2 end = project(game, road.points[i]);
            const float edgeWidth = (road.width + 3.0F) * game.zoom() * 0.72F;
            const float roadWidth = road.width * game.zoom() * 0.72F;
            DrawLineEx(start, end, edgeWidth, edge);
            DrawCircleV(start, edgeWidth / 2.0F, edge);
            DrawCircleV(end, edgeWidth / 2.0F, edge);
            DrawLineEx(start, end, roadWidth, asphalt);
            DrawCircleV(start, roadWidth / 2.0F, asphalt);
            DrawCircleV(end, roadWidth / 2.0F, asphalt);
        }
    }
}

void Renderer::drawBuildings(const Game& game, const Bounds& visible) const {
    std::vector<const Building*> buildings;
    for (const Building& building : game.world().buildings) {
        if (overlaps(building.bounds, visible)) {
            buildings.push_back(&building);
        }
    }
    std::sort(buildings.begin(), buildings.end(), [](const Building* lhs, const Building* rhs) {
        return lhs->bounds.maxX + lhs->bounds.maxY < rhs->bounds.maxX + rhs->bounds.maxY;
    });

    for (const Building* building : buildings) {
        for (std::size_t i = 0; i + 2 < building->triangles.size(); i += 3) {
            const Vector2 a = Vector2Add(
                project(game, building->points[building->triangles[i]]), {8.0F, 10.0F});
            const Vector2 b = Vector2Add(
                project(game, building->points[building->triangles[i + 1]]), {8.0F, 10.0F});
            const Vector2 c = Vector2Add(
                project(game, building->points[building->triangles[i + 2]]), {8.0F, 10.0F});
            drawScreenTriangle(a, b, c, {20, 23, 25, 80});
        }

        for (std::size_t i = 0; i < building->points.size(); ++i) {
            const Vector2 start = building->points[i];
            const Vector2 end = building->points[(i + 1) % building->points.size()];
            const float light = (end.x - start.x) - (end.y - start.y) > 0.0F ? 1.0F : 0.82F;
            const Color wall{
                static_cast<unsigned char>(building->wallColor.r * light),
                static_cast<unsigned char>(building->wallColor.g * light),
                static_cast<unsigned char>(building->wallColor.b * light),
                255,
            };
            drawScreenQuad(
                project(game, start),
                project(game, end),
                project(game, end, building->height),
                project(game, start, building->height),
                wall);
        }
        drawPolygon(
            game,
            building->points,
            building->triangles,
            building->roofColor,
            building->height);
    }
}

void Renderer::drawVehicle(const Game& game, const Vehicle& vehicle) const {
    const VehicleSpecification& specification = vehicleSpecification(vehicle.type);
    const Vector2 forward{std::cos(vehicle.angle), std::sin(vehicle.angle)};
    const Vector2 side{-forward.y, forward.x};
    const float halfLength = specification.length / 2.0F;
    const float halfWidth = specification.width / 2.0F;
    const auto localPoint = [&](float longitudinal, float lateral) {
        return Vector2Add(
            vehicle.position,
            Vector2Add(
                Vector2Scale(forward, longitudinal),
                Vector2Scale(side, lateral)));
    };

    const std::vector<Vector2> body{
        localPoint(halfLength, -halfWidth * 0.72F),
        localPoint(halfLength * 0.93F, -halfWidth),
        localPoint(-halfLength * 0.93F, -halfWidth),
        localPoint(-halfLength, -halfWidth * 0.72F),
        localPoint(-halfLength, halfWidth * 0.72F),
        localPoint(-halfLength * 0.93F, halfWidth),
        localPoint(halfLength * 0.93F, halfWidth),
        localPoint(halfLength, halfWidth * 0.72F),
    };

    std::vector<Vector2> shadow = body;
    for (Vector2& point : shadow) {
        point = Vector2Add(point, {0.35F, 0.35F});
    }
    drawConvexPolygon(game, shadow, {0, 0, 0, 72});

    const float bodyHeight = isLargeVehicle(vehicle.type) ? 1.5F : 0.75F;
    const Color bodyColor = vehicle.health <= 0.0F ? Color{43, 39, 36, 255} : vehicle.color;
    const Color bodyRoof{
        static_cast<unsigned char>(std::min(255.0F, bodyColor.r * 1.12F)),
        static_cast<unsigned char>(std::min(255.0F, bodyColor.g * 1.12F)),
        static_cast<unsigned char>(std::min(255.0F, bodyColor.b * 1.12F)),
        255,
    };
    drawPrism(game, body, 0.0F, bodyHeight, bodyColor, bodyRoof);
    if (vehicle.health <= 0.0F) {
        return;
    }

    std::vector<Vector2> cabin;
    if (vehicle.type == VehicleType::Bus || vehicle.type == VehicleType::Truck) {
        cabin = {
            localPoint(halfLength * 0.55F, -halfWidth * 0.92F),
            localPoint(halfLength * 0.92F, -halfWidth * 0.92F),
            localPoint(halfLength * 0.92F, halfWidth * 0.92F),
            localPoint(halfLength * 0.55F, halfWidth * 0.92F),
        };
    } else {
        cabin = {
            localPoint(halfLength * 0.42F, -halfWidth * 0.86F),
            localPoint(-halfLength * 0.34F, -halfWidth * 0.86F),
            localPoint(-halfLength * 0.34F, halfWidth * 0.86F),
            localPoint(halfLength * 0.42F, halfWidth * 0.86F),
        };
    }
    const float cabinTop = bodyHeight +
        (vehicle.type == VehicleType::Bus || vehicle.type == VehicleType::Truck ? 1.2F : 0.62F);
    const Color cabinWall{
        static_cast<unsigned char>(bodyColor.r * 0.82F),
        static_cast<unsigned char>(bodyColor.g * 0.82F),
        static_cast<unsigned char>(bodyColor.b * 0.82F),
        255,
    };
    drawPrism(game, cabin, bodyHeight, cabinTop, cabinWall, {35, 42, 51, 255});

    if (hasEmergencyLights(vehicle.type)) {
        const Vector2 lightPosition = project(game, vehicle.position, cabinTop + 0.18F);
        const Color lightColor = vehicle.sirenEnabled &&
                (static_cast<int>(GetTime() * 6.0) % 2 == 0)
            ? Color{77, 139, 255, 255}
            : Color{255, 77, 77, 255};
        if (vehicle.sirenEnabled) {
            DrawCircleGradient(
                static_cast<int>(lightPosition.x),
                static_cast<int>(lightPosition.y),
                game.zoom() * 4.0F,
                Fade(lightColor, 0.55F),
                BLANK);
        }
        DrawRectangle(
            static_cast<int>(lightPosition.x - game.zoom() * 0.5F),
            static_cast<int>(lightPosition.y - game.zoom() * 0.22F),
            static_cast<int>(game.zoom()),
            static_cast<int>(game.zoom() * 0.44F),
            vehicle.sirenEnabled ? lightColor : Color{42, 53, 80, 255});
    }
}

void Renderer::drawPedestrian(const Game& game, const Pedestrian& pedestrian) const {
    const Vector2 feet = project(game, pedestrian.position);
    const Vector2 hip = project(game, pedestrian.position, 0.8F);
    const Vector2 neck = project(game, pedestrian.position, 1.5F);
    const Vector2 head = project(game, pedestrian.position, 1.72F);
    DrawEllipse(
        static_cast<int>(feet.x) + 2,
        static_cast<int>(feet.y) + 3,
        game.zoom() * 0.25F,
        game.zoom() * 0.12F,
        {15, 18, 20, 100});
    DrawLineEx(feet, hip, std::max(2.0F, game.zoom() * 0.28F), pedestrian.trousers);
    DrawLineEx(hip, neck, std::max(3.0F, game.zoom() * 0.4F), pedestrian.shirt);
    DrawCircleV(head, std::max(2.0F, game.zoom() * 0.22F), pedestrian.skin);
}

void Renderer::drawPlayer(const Game& game) const {
    const Vector2 feet = project(game, game.playerPosition());
    const Vector2 head = project(game, game.playerPosition(), 1.75F);
    DrawLineEx(feet, head, std::max(2.0F, game.zoom() * 0.35F), ORANGE);
    DrawCircleV(head, std::max(2.0F, game.zoom() * 0.22F), {225, 180, 140, 255});
}

void Renderer::drawPickup(const Game& game, const Pickup& pickup) const {
    Color color = GOLD;
    switch (pickup.type) {
        case PickupType::Health: color = GREEN; break;
        case PickupType::Armour: color = SKYBLUE; break;
        case PickupType::Pistol: color = BEIGE; break;
        case PickupType::SubmachineGun: color = GRAY; break;
        case PickupType::Shotgun: color = BROWN; break;
        case PickupType::Money: color = GOLD; break;
    }
    const Vector2 position = project(game, pickup.position, 0.45F);
    DrawCircleV(position, std::max(3.0F, game.zoom() * 0.32F), Fade(color, 0.3F));
    DrawCircleLines(
        static_cast<int>(position.x),
        static_cast<int>(position.y),
        std::max(4.0F, game.zoom() * 0.42F),
        color);
}

void Renderer::drawHud(const Game& game) const {
    for (int i = 0; i < 5; ++i) {
        drawText(
            i < static_cast<int>(std::ceil(game.wantedLevel())) ? "★" : "☆",
            18.0F + static_cast<float>(i) * 25.0F,
            12.0F,
            29.0F,
            i < game.wantedLevel() ? GOLD : Color{120, 115, 65, 150});
    }
    drawText("HP", 18, 52, 13, RAYWHITE);
    DrawRectangle(50, 54, 170, 12, {20, 20, 24, 220});
    DrawRectangle(50, 54, static_cast<int>(170.0F * game.health() / 100.0F), 12, {61, 220, 132, 255});
    drawText("AR", 18, 76, 13, RAYWHITE);
    DrawRectangle(50, 78, 170, 12, {20, 20, 24, 220});
    DrawRectangle(50, 78, static_cast<int>(170.0F * game.armour() / 100.0F), 12, {74, 168, 255, 255});
    drawText(weaponSpecification(game.weapon()).name.data(), 18, 106, 18, RAYWHITE);
    drawText(TextFormat("%d", game.ammunition()), 92, 106, 18, GOLD);

    const char* cash = TextFormat("%d Kč", game.money());
    drawText(cash, GetScreenWidth() - textWidth(cash, 36) - 22, 18, 36, {61, 220, 132, 255});
    const int hours = static_cast<int>(game.clock()) / 3600;
    const int minutes = (static_cast<int>(game.clock()) / 60) % 60;
    const char* time = TextFormat("%02d:%02d", hours, minutes);
    drawText(time, GetScreenWidth() - textWidth(time, 21) - 24, 59, 21, RAYWHITE);

    drawMinimap(game);
    const Vector2 focus = game.currentVehicle() != nullptr
        ? game.currentVehicle()->position
        : game.playerPosition();
    drawText(game.world().streetNameAt(focus).c_str(), 18, GetScreenHeight() - 38, 18, RAYWHITE);
    if (game.currentVehicle() != nullptr) {
        const float speed = Vector2Length(game.currentVehicle()->velocity) * 3.6F;
        drawText(TextFormat("%3d", static_cast<int>(speed)), GetScreenWidth() - 112, GetScreenHeight() - 65, 42, RAYWHITE);
        drawText("km/h", GetScreenWidth() - 55, GetScreenHeight() - 36, 15, LIGHTGRAY);
        const auto& specification = vehicleSpecification(game.currentVehicle()->type);
        const std::string vehicleStatus = std::string(specification.name) + "  " +
            std::to_string(static_cast<int>(std::max(
                0.0F,
                std::round(game.currentVehicle()->health /
                           game.currentVehicle()->maximumHealth * 100.0F)))) + "%";
        drawText(
            vehicleStatus.c_str(),
            GetScreenWidth() - textWidth(vehicleStatus.c_str(), 14) - 20,
            GetScreenHeight() - 86,
            14,
            LIGHTGRAY);
    }
    if (game.toastTime() > 0.0F) {
        drawText(
            game.toast().c_str(),
            GetScreenWidth() / 2.0F - textWidth(game.toast().c_str(), 24) / 2.0F,
            100,
            24,
            RAYWHITE);
    }
    if (game.isDown()) {
        DrawRectangle(0, 0, GetScreenWidth(), GetScreenHeight(), {25, 0, 0, 150});
        drawText(
            game.downTitle().c_str(),
            GetScreenWidth() / 2.0F - textWidth(game.downTitle().c_str(), 58) / 2.0F,
            GetScreenHeight() / 2.0F - 60.0F,
            58,
            game.downTitle() == "BUSTED" ? SKYBLUE : RED);
        drawText(
            game.downMessage().c_str(),
            GetScreenWidth() / 2.0F - textWidth(game.downMessage().c_str(), 19) / 2.0F,
            GetScreenHeight() / 2.0F + 15.0F,
            19,
            RAYWHITE);
    }
}

void Renderer::drawMinimap(const Game& game) const {
    constexpr int size = 190;
    constexpr int x = 18;
    const int y = GetScreenHeight() - size - 48;
    DrawRectangle(x - 3, y - 3, size + 6, size + 6, {110, 118, 128, 255});
    DrawRectangle(x, y, size, size, {13, 16, 22, 255});
    BeginScissorMode(x, y, size, size);

    constexpr float scale = 0.42F;
    const Vector2 center{x + size / 2.0F, y + size / 2.0F};
    const Vector2 focus = game.currentVehicle() != nullptr
        ? game.currentVehicle()->position
        : game.playerPosition();
    for (const Road& road : game.world().roads) {
        if (focus.x < road.bounds.minX - 230.0F || focus.x > road.bounds.maxX + 230.0F ||
            focus.y < road.bounds.minY - 230.0F || focus.y > road.bounds.maxY + 230.0F) {
            continue;
        }
        for (std::size_t i = 1; i < road.points.size(); ++i) {
            const Vector2 start = Vector2Add(
                center,
                Vector2Scale(Vector2Subtract(road.points[i - 1], focus), scale));
            const Vector2 end = Vector2Add(
                center,
                Vector2Scale(Vector2Subtract(road.points[i], focus), scale));
            DrawLineEx(start, end, std::max(1.0F, road.width * scale), road.roadClass < 4 ? LIGHTGRAY : GRAY);
        }
    }
    for (const Building& building : game.world().buildings) {
        if (focus.x < building.bounds.minX - 230.0F ||
            focus.x > building.bounds.maxX + 230.0F ||
            focus.y < building.bounds.minY - 230.0F ||
            focus.y > building.bounds.maxY + 230.0F) {
            continue;
        }
        std::vector<Vector2> points;
        points.reserve(building.points.size());
        for (const Vector2 point : building.points) {
            points.push_back(Vector2Add(center, Vector2Scale(Vector2Subtract(point, focus), scale)));
        }
        for (std::size_t i = 0; i + 2 < building.triangles.size(); i += 3) {
            drawScreenTriangle(
                points[building.triangles[i]],
                points[building.triangles[i + 1]],
                points[building.triangles[i + 2]],
                {200, 200, 190, 210});
        }
    }
    EndScissorMode();

    const Vector2 direction{std::cos(game.playerAngle()), std::sin(game.playerAngle())};
    const Vector2 side{-direction.y, direction.x};
    drawScreenTriangle(
        Vector2Add(center, Vector2Scale(direction, 9.0F)),
        Vector2Add(center, Vector2Add(Vector2Scale(direction, -6.0F), Vector2Scale(side, 5.0F))),
        Vector2Add(center, Vector2Add(Vector2Scale(direction, -6.0F), Vector2Scale(side, -5.0F))),
        RAYWHITE);
}

void Renderer::drawFullMap(const Game& game) const {
    ClearBackground({13, 16, 22, 255});
    const World& world = game.world();
    const float scale = std::min(
        (GetScreenWidth() - 80.0F) / world.width,
        (GetScreenHeight() - 100.0F) / world.height);
    const Vector2 origin{
        (GetScreenWidth() - world.width * scale) / 2.0F,
        (GetScreenHeight() - world.height * scale) / 2.0F + 20.0F,
    };
    for (const Road& road : world.roads) {
        for (std::size_t i = 1; i < road.points.size(); ++i) {
            DrawLineEx(
                Vector2Add(origin, Vector2Scale(road.points[i - 1], scale)),
                Vector2Add(origin, Vector2Scale(road.points[i], scale)),
                std::max(1.0F, road.width * scale),
                road.roadClass < 4 ? LIGHTGRAY : DARKGRAY);
        }
    }
    const Vector2 player = game.currentVehicle() != nullptr
        ? game.currentVehicle()->position
        : game.playerPosition();
    DrawCircleV(Vector2Add(origin, Vector2Scale(player, scale)), 6, GOLD);
    drawText("PRAHA 13  -  TAB / M zavřít", 30, 20, 24, GOLD);
}

void Renderer::drawMenu() const {
    ClearBackground({14, 17, 24, 255});
    constexpr const char* title = "PRAHA 13";
    drawText(title, GetScreenWidth() / 2.0F - textWidth(title, 64) / 2.0F, 80, 64, GOLD);
    constexpr const char* subtitle = "Nativní raylib verze - skutečná geometrie OpenStreetMap";
    drawText(subtitle, GetScreenWidth() / 2.0F - textWidth(subtitle, 22) / 2.0F, 160, 22, LIGHTGRAY);
    constexpr std::array controls{
        "WASD   chůze / řízení", "SHIFT  běh",
        "F / ENTER  nastoupit nebo vystoupit", "SPACE  ruční brzda",
        "Kolečko myši  přiblížení", "TAB / M  celá mapa", "P / ESC  pauza",
    };
    int y = 235;
    for (const char* control : controls) {
        drawText(control, GetScreenWidth() / 2.0F - 210.0F, static_cast<float>(y), 20, RAYWHITE);
        y += 31;
    }
    DrawRectangle(GetScreenWidth() / 2 - 110, y + 20, 220, 52, GOLD);
    drawText("STISKNĚTE ENTER", GetScreenWidth() / 2.0F - 98.0F, y + 34.0F, 21, {20, 20, 25, 255});
    drawText("Mapová data © přispěvatelé OpenStreetMap - ODbL", 20, GetScreenHeight() - 30, 16, GRAY);
}

void Renderer::drawPause() const {
    DrawRectangle(0, 0, GetScreenWidth(), GetScreenHeight(), {0, 0, 0, 180});
    drawText("PAUZA", GetScreenWidth() / 2.0F - 80.0F, GetScreenHeight() / 2.0F - 30.0F, 48, GOLD);
}

void Renderer::drawScreenTriangle(Vector2 a, Vector2 b, Vector2 c, Color color) const {
    if (crossProduct(a, b, c) > 0.0F) {
        std::swap(b, c);
    }
    DrawTriangle(a, b, c, color);
}

void Renderer::drawScreenQuad(Vector2 a, Vector2 b, Vector2 c, Vector2 d, Color color) const {
    drawScreenTriangle(a, b, c, color);
    drawScreenTriangle(a, c, d, color);
}

void Renderer::drawPolygon(
    const Game& game,
    const std::vector<Vector2>& points,
    const std::vector<int>& triangles,
    Color color,
    float height) const {
    for (std::size_t i = 0; i + 2 < triangles.size(); i += 3) {
        drawScreenTriangle(
            project(game, points[triangles[i]], height),
            project(game, points[triangles[i + 1]], height),
            project(game, points[triangles[i + 2]], height),
            color);
    }
}

void Renderer::drawConvexPolygon(
    const Game& game,
    const std::vector<Vector2>& points,
    Color color,
    float height) const {
    if (points.size() < 3) {
        return;
    }
    const Vector2 anchor = project(game, points.front(), height);
    for (std::size_t i = 1; i + 1 < points.size(); ++i) {
        drawScreenTriangle(
            anchor,
            project(game, points[i], height),
            project(game, points[i + 1], height),
            color);
    }
}

void Renderer::drawPrism(
    const Game& game,
    const std::vector<Vector2>& footprint,
    float bottom,
    float top,
    Color wallColor,
    Color roofColor) const {
    if (footprint.size() < 3) {
        return;
    }
    for (std::size_t i = 0; i < footprint.size(); ++i) {
        const Vector2 start = footprint[i];
        const Vector2 end = footprint[(i + 1) % footprint.size()];
        drawScreenQuad(
            project(game, start, bottom),
            project(game, end, bottom),
            project(game, end, top),
            project(game, start, top),
            wallColor);
    }
    drawConvexPolygon(game, footprint, roofColor, top);
}

void Renderer::drawText(const char* text, float x, float y, float size, Color color) const {
    DrawTextEx(font_, text, {x, y}, size, size * 0.035F, color);
}

float Renderer::textWidth(const char* text, float size) const {
    return MeasureTextEx(font_, text, size, size * 0.035F).x;
}

}  // namespace praha
