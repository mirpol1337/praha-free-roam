#include "game/WeaponTypes.hpp"

#include <array>
#include <cstddef>

namespace praha {
namespace {

constexpr std::array<WeaponSpecification, 4> kWeapons{{
    {"Pěsti", 10.0F, 0.38F, 0.0F, 0.0F, 0, true, 1.8F},
    {"Pistole", 26.0F, 0.26F, 150.0F, 0.022F, 1, false, 0.0F},
    {"Samopal", 15.0F, 0.075F, 160.0F, 0.085F, 1, false, 0.0F},
    {"Brokovnice", 14.0F, 0.78F, 140.0F, 0.20F, 7, false, 0.0F},
}};

}  // namespace

const WeaponSpecification& weaponSpecification(WeaponType type) {
    return kWeapons[static_cast<std::size_t>(type)];
}

}  // namespace praha

