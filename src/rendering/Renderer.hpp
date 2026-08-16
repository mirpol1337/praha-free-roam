#pragma once

#include "game/Game.hpp"
#include "world/Geometry.hpp"

#include <raylib.h>

#include <string>
#include <vector>

namespace praha {

class Renderer {
public:
    Renderer();
    Renderer(const Renderer&) = delete;
    Renderer& operator=(const Renderer&) = delete;

    void shutdown();
    void draw(const Game& game) const;
    [[nodiscard]] Vector2 screenToWorld(const Game& game, Vector2 screen) const;

private:
    [[nodiscard]] Vector2 project(const Game& game, Vector2 world, float height = 0.0F) const;
    [[nodiscard]] Bounds visibleBounds(const Game& game) const;

    void drawWorld(const Game& game) const;
    void drawRoads(const Game& game, const Bounds& visible) const;
    void drawBuildings(const Game& game, const Bounds& visible) const;
    void drawTrees(const Game& game, const Bounds& visible) const;
    void drawVehicle(const Game& game, const Vehicle& vehicle) const;
    void drawPedestrian(const Game& game, const Pedestrian& pedestrian) const;
    void drawPlayer(const Game& game) const;
    void drawPickup(const Game& game, const Pickup& pickup) const;
    void drawHud(const Game& game) const;
    void drawMinimap(const Game& game) const;
    void drawFullMap(const Game& game) const;
    void drawMenu() const;
    void drawPause() const;

    void drawScreenTriangle(Vector2 a, Vector2 b, Vector2 c, Color color) const;
    void drawScreenQuad(Vector2 a, Vector2 b, Vector2 c, Vector2 d, Color color) const;
    void drawPolygon(
        const Game& game,
        const std::vector<Vector2>& points,
        const std::vector<int>& triangles,
        Color color,
        float height = 0.0F) const;
    void drawConvexPolygon(
        const Game& game,
        const std::vector<Vector2>& points,
        Color color,
        float height = 0.0F) const;
    void drawPrism(
        const Game& game,
        const std::vector<Vector2>& footprint,
        float bottom,
        float top,
        Color wallColor,
        Color roofColor) const;
    void drawText(const char* text, float x, float y, float size, Color color) const;
    [[nodiscard]] float textWidth(const char* text, float size) const;

    Font font_{};
    bool ownsFont_ = false;
};

}  // namespace praha
