#pragma once

#include <string_view>

namespace praha {

enum class VehicleType {
    Sedan,
    Hatchback,
    Classic,
    Sport,
    Van,
    Truck,
    Bus,
    Taxi,
    Police,
    Ambulance,
};

struct VehicleSpecification {
    std::string_view name;
    float length;
    float width;
    float maximumSpeed;
    float acceleration;
    float grip;
    float turnRate;
    float health;
    float mass;
};

[[nodiscard]] const VehicleSpecification& vehicleSpecification(VehicleType type);
[[nodiscard]] bool isLargeVehicle(VehicleType type);
[[nodiscard]] bool hasEmergencyLights(VehicleType type);

}  // namespace praha

