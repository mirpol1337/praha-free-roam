#pragma once

#include "game/VehicleTypes.hpp"
#include "game/WeaponTypes.hpp"

#include <raylib.h>

#include <cstddef>

namespace praha {

struct Vehicle {
    VehicleType type = VehicleType::Sedan;
    Vector2 position{};
    Vector2 velocity{};
    float angle = 0.0F;
    float health = 100.0F;
    float maximumHealth = 100.0F;
    Color color = RED;
    bool police = false;
    bool autonomous = false;
    bool sirenEnabled = false;
    bool destroyed = false;
    float burningTime = 0.0F;
    std::size_t roadIndex = 0;
    std::size_t targetPoint = 0;
    std::size_t nodeIndex = 0;
    std::size_t previousNodeIndex = 0;
};

struct Pedestrian {
    Vector2 position{};
    Vector2 target{};
    float angle = 0.0F;
    float retargetTime = 0.0F;
    float health = 40.0F;
    float panicTime = 0.0F;
    bool police = false;
    float shootCooldown = 0.0F;
    Color shirt{210, 80, 63, 255};
    Color trousers{50, 55, 70, 255};
    Color skin{232, 189, 148, 255};
};

struct Bullet {
    Vector2 position{};
    Vector2 velocity{};
    float lifetime = 0.6F;
    float damage = 0.0F;
    bool firedByPlayer = true;
};

enum class PickupType { Health, Armour, Pistol, SubmachineGun, Shotgun, Money };

struct Pickup {
    Vector2 position{};
    PickupType type = PickupType::Health;
    float cooldown = 0.0F;
};

enum class ParticleType { Generic, Smoke, Fire, Spark };

struct Particle {
    Vector2 position{};
    Vector2 velocity{};
    float height = 0.0F;
    float verticalVelocity = 0.0F;
    float lifetime = 0.0F;
    float maximumLifetime = 0.0F;
    float size = 0.5F;
    Color color = WHITE;
    ParticleType type = ParticleType::Generic;
};

}  // namespace praha
