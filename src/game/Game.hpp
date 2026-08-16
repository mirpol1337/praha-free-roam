#pragma once

#include "game/Entities.hpp"
#include "world/World.hpp"

#include <raylib.h>

#include <random>
#include <array>
#include <string>
#include <utility>
#include <vector>

namespace praha {

enum class GameMode { Menu, Playing, Paused, Map };

class Game {
public:
    explicit Game(World world);

    void update(float deltaTime, Vector2 mouseWorld);
    void setMode(GameMode mode) { mode_ = mode; }
    [[nodiscard]] GameMode mode() const { return mode_; }

    [[nodiscard]] const World& world() const { return world_; }
    [[nodiscard]] Vector2 playerPosition() const { return playerPosition_; }
    [[nodiscard]] float playerAngle() const { return playerAngle_; }
    [[nodiscard]] Vector2 cameraPosition() const { return cameraPosition_; }
    [[nodiscard]] float zoom() const { return zoom_; }
    [[nodiscard]] float health() const { return health_; }
    [[nodiscard]] float armour() const { return armour_; }
    [[nodiscard]] int money() const { return money_; }
    [[nodiscard]] int ammunition() const { return ammunition_[static_cast<std::size_t>(weapon_)]; }
    [[nodiscard]] WeaponType weapon() const { return weapon_; }
    [[nodiscard]] float clock() const { return clock_; }
    [[nodiscard]] float wantedLevel() const { return wantedLevel_; }
    [[nodiscard]] const std::string& toast() const { return toast_; }
    [[nodiscard]] float toastTime() const { return toastTime_; }
    [[nodiscard]] bool isDown() const { return down_; }
    [[nodiscard]] const std::string& downTitle() const { return downTitle_; }
    [[nodiscard]] const std::string& downMessage() const { return downMessage_; }
    [[nodiscard]] const Vehicle* currentVehicle() const { return currentVehicle_; }
    [[nodiscard]] const std::vector<Vehicle>& vehicles() const { return vehicles_; }
    [[nodiscard]] const std::vector<Pedestrian>& pedestrians() const { return pedestrians_; }
    [[nodiscard]] const std::vector<Bullet>& bullets() const { return bullets_; }
    [[nodiscard]] const std::vector<Pickup>& pickups() const { return pickups_; }
    [[nodiscard]] const std::vector<Particle>& particles() const { return particles_; }

private:
    void spawnVehicles();
    void spawnPedestrians();
    void spawnPickups();
    void updateOnFoot(float deltaTime, Vector2 mouseWorld);
    void updateDriving(float deltaTime);
    void updateTraffic(Vehicle& vehicle, float deltaTime);
    void updatePedestrians(float deltaTime);
    void handleVehiclePedestrianCollisions();
    void handleVehicleCollisions();
    void updateVehicleDamage(float deltaTime);
    void updateParticles(float deltaTime);
    void managePopulation(float deltaTime);
    void explodeVehicle(Vehicle& vehicle);
    void addSparks(Vector2 position);
    void updateBullets(float deltaTime);
    void collectPickups(float deltaTime);
    void checkGarages();
    void updateWantedLevel(float deltaTime);
    void spawnPoliceVehicle();
    void spawnPoliceOfficer();
    void damagePlayer(float damage, bool busted = false);
    void beginDownState(bool busted);
    void respawnPlayer();
    void enterNearestVehicle();
    void cycleWeapon(int direction);
    void fireWeapon(Vector2 mouseWorld);
    [[nodiscard]] bool vehicleBlockedAt(const Vehicle& vehicle, float x, float y) const;

    [[nodiscard]] Vector2 randomFreePosition(float minimumRadius, float maximumRadius);
    [[nodiscard]] std::vector<std::pair<std::size_t, std::size_t>> nearbyRoadPoints(
        float radius) const;

    World world_;
    Vector2 playerPosition_{};
    Vector2 cameraPosition_{};
    float playerAngle_ = 0.0F;
    float health_ = 100.0F;
    float armour_ = 0.0F;
    int money_ = 500;
    int kills_ = 0;
    WeaponType weapon_ = WeaponType::Pistol;
    std::array<int, 4> ammunition_{{-1, 60, 0, 0}};
    float zoom_ = 7.0F;
    float clock_ = 9.0F * 3600.0F;
    float wantedLevel_ = 0.0F;
    float wantedCooldown_ = 0.0F;
    float shotCooldown_ = 0.0F;
    float toastTime_ = 4.0F;
    float elapsedTime_ = 0.0F;
    float garageCooldownUntil_ = 0.0F;
    float policeSpawnCooldown_ = 0.0F;
    float bustProgress_ = 0.0F;
    float downTimer_ = 0.0F;
    float populationTimer_ = 0.0F;
    bool down_ = false;
    bool downWasBust_ = false;
    Vector2 respawnPosition_{};
    std::string downTitle_;
    std::string downMessage_;
    std::string toast_ = "Petrbokova, Velká Ohrada\nFree roam — jeď kam chceš.";
    Vehicle* currentVehicle_ = nullptr;
    std::vector<Vehicle> vehicles_;
    std::vector<Pedestrian> pedestrians_;
    std::vector<Bullet> bullets_;
    std::vector<Pickup> pickups_;
    std::vector<Particle> particles_;
    GameMode mode_ = GameMode::Menu;
    std::mt19937 random_{13013};
};

}  // namespace praha
