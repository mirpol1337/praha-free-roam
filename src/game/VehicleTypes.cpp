#include "game/VehicleTypes.hpp"

#include <array>
#include <cstddef>

namespace praha {
namespace {

constexpr std::array<VehicleSpecification, 10> kVehicleSpecifications{{
    {"Oktáv 1.9", 4.5F, 1.80F, 34.0F, 6.4F, 0.88F, 2.5F, 100.0F, 1.0F},
    {"Fabián", 4.0F, 1.72F, 32.0F, 6.6F, 0.89F, 2.7F, 90.0F, 0.92F},
    {"Trabi 601", 3.5F, 1.50F, 23.0F, 4.0F, 0.82F, 2.6F, 65.0F, 0.75F},
    {"Kanec GT", 4.4F, 1.90F, 52.0F, 11.0F, 0.91F, 2.6F, 90.0F, 1.05F},
    {"Dodávka", 5.4F, 2.00F, 28.0F, 5.0F, 0.84F, 2.0F, 140.0F, 1.6F},
    {"Tatra 815", 8.2F, 2.50F, 24.0F, 3.6F, 0.79F, 1.4F, 240.0F, 3.2F},
    {"Autobus 184", 12.0F, 2.55F, 22.0F, 3.2F, 0.79F, 1.2F, 260.0F, 3.6F},
    {"Taxi Praha", 4.5F, 1.80F, 35.0F, 6.7F, 0.88F, 2.5F, 100.0F, 1.0F},
    {"Policie ČR", 4.7F, 1.85F, 44.0F, 9.0F, 0.91F, 2.7F, 130.0F, 1.1F},
    {"Sanitka", 5.6F, 2.10F, 33.0F, 6.0F, 0.86F, 2.1F, 150.0F, 1.5F},
}};

}  // namespace

const VehicleSpecification& vehicleSpecification(VehicleType type) {
    return kVehicleSpecifications[static_cast<std::size_t>(type)];
}

bool isLargeVehicle(VehicleType type) {
    return type == VehicleType::Van || type == VehicleType::Truck || type == VehicleType::Bus;
}

bool hasEmergencyLights(VehicleType type) {
    return type == VehicleType::Police || type == VehicleType::Ambulance;
}

}  // namespace praha

