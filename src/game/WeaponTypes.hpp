#pragma once

#include <string_view>

namespace praha {

enum class WeaponType { Fists, Pistol, SubmachineGun, Shotgun };

struct WeaponSpecification {
    std::string_view name;
    float damage;
    float fireInterval;
    float projectileSpeed;
    float spread;
    int pellets;
    bool melee;
    float range;
};

[[nodiscard]] const WeaponSpecification& weaponSpecification(WeaponType type);

}  // namespace praha

