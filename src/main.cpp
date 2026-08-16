#include "game/Game.hpp"
#include "rendering/Renderer.hpp"
#include "world/World.hpp"

#include <raylib.h>

#include <algorithm>
#include <exception>
#include <filesystem>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

std::string findMapPath() {
    namespace fs = std::filesystem;
    const std::vector<fs::path> candidates{
        fs::path("data/prague13.json"),
        fs::path(GetApplicationDirectory()) / "data/prague13.json",
        fs::path(GetApplicationDirectory()).parent_path() / "Resources/data/prague13.json",
    };
    for (const fs::path& path : candidates) {
        if (fs::exists(path)) {
            return path.string();
        }
    }
    throw std::runtime_error("data/prague13.json was not found next to the game");
}

void drawLoadError(const std::exception& error) {
    while (!WindowShouldClose()) {
        BeginDrawing();
        ClearBackground(BLACK);
        DrawText("Could not load Prague map:", 30, 30, 28, RED);
        DrawText(error.what(), 30, 70, 20, RAYWHITE);
        EndDrawing();
    }
}

void handleOverlayInput(praha::Game& game) {
    using praha::GameMode;
    switch (game.mode()) {
        case GameMode::Menu:
            if (IsKeyPressed(KEY_ENTER)) {
                game.setMode(GameMode::Playing);
            }
            break;
        case GameMode::Map:
            if (IsKeyPressed(KEY_TAB) || IsKeyPressed(KEY_M) || IsKeyPressed(KEY_ESCAPE)) {
                game.setMode(GameMode::Playing);
            }
            break;
        case GameMode::Paused:
            if (IsKeyPressed(KEY_ESCAPE) || IsKeyPressed(KEY_P) || IsKeyPressed(KEY_ENTER)) {
                game.setMode(GameMode::Playing);
            }
            break;
        case GameMode::Playing:
            break;
    }
}

}  // namespace

int main() {
    SetConfigFlags(FLAG_WINDOW_RESIZABLE | FLAG_VSYNC_HINT);
    InitWindow(1280, 720, "Praha 13 - Free Roam");
    SetTargetFPS(60);

    try {
        praha::World world;
        world.load(findMapPath());
        praha::Game game(std::move(world));
        praha::Renderer renderer;

        while (!WindowShouldClose()) {
            const float deltaTime = std::min(GetFrameTime(), 0.05F);
            const praha::GameMode modeAtFrameStart = game.mode();
            handleOverlayInput(game);
            if (modeAtFrameStart == praha::GameMode::Playing &&
                game.mode() == praha::GameMode::Playing) {
                game.update(
                    deltaTime,
                    renderer.screenToWorld(game, GetMousePosition()));
            }

            BeginDrawing();
            renderer.draw(game);
            EndDrawing();
        }

        renderer.shutdown();
    } catch (const std::exception& error) {
        drawLoadError(error);
        CloseWindow();
        return 1;
    }

    CloseWindow();
    return 0;
}
