#include "game/Game.hpp"

#include <raymath.h>

#include <algorithm>
#include <array>
#include <cmath>

namespace praha {
namespace {

constexpr float kPi = 3.14159265358979323846F;
constexpr float kIsometricTilt = 0.52F;

float randomUnit(std::mt19937& random) {
    return static_cast<float>(random() % 10000) / 10000.0F;
}

}  // namespace

Game::Game(World world)
    : world_(std::move(world)),
      playerPosition_(world_.spawn),
      cameraPosition_(world_.spawn) {
    spawnVehicles();
    spawnPedestrians();
    spawnPickups();
}

void Game::update(float deltaTime, Vector2 mouseWorld) {
    if (down_) {
        downTimer_ -= deltaTime;
        if (downTimer_ <= 0.0F) respawnPlayer();
        return;
    }
    if (IsKeyPressed(KEY_ESCAPE) || IsKeyPressed(KEY_P)) {
        mode_ = GameMode::Paused;
        return;
    }
    if (IsKeyPressed(KEY_TAB) || IsKeyPressed(KEY_M)) {
        mode_ = GameMode::Map;
        return;
    }

    elapsedTime_ += deltaTime;
    zoom_ = std::clamp(zoom_ + GetMouseWheelMove() * 0.7F, 3.0F, 14.0F);
    clock_ = std::fmod(clock_ + deltaTime * 120.0F, 86400.0F);
    wantedCooldown_ -= deltaTime;
    shotCooldown_ -= deltaTime;
    if (wantedCooldown_ < 0.0F) {
        wantedLevel_ = std::max(0.0F, wantedLevel_ - deltaTime * 0.07F);
    }

    if (currentVehicle_ != nullptr) {
        updateDriving(deltaTime);
        if (IsMouseButtonDown(MOUSE_BUTTON_LEFT) || IsKeyDown(KEY_LEFT_CONTROL)) {
            fireWeapon(mouseWorld);
        }
    } else {
        updateOnFoot(deltaTime, mouseWorld);
    }
    updatePedestrians(deltaTime);
    updateBullets(deltaTime);
    handleVehiclePedestrianCollisions();
    handleVehicleCollisions();
    updateVehicleDamage(deltaTime);
    updateParticles(deltaTime);
    managePopulation(deltaTime);
    collectPickups(deltaTime);
    checkGarages();
    updateWantedLevel(deltaTime);

    for (Vehicle& vehicle : vehicles_) {
        if (vehicle.autonomous && &vehicle != currentVehicle_) {
            updateTraffic(vehicle, deltaTime);
        }
    }

    const Vector2 target = currentVehicle_ != nullptr
        ? currentVehicle_->position
        : playerPosition_;
    const float cameraBlend = 1.0F - std::pow(0.001F, deltaTime);
    cameraPosition_ = Vector2Lerp(cameraPosition_, target, cameraBlend);
    toastTime_ = std::max(0.0F, toastTime_ - deltaTime);
}

void Game::checkGarages() {
    if (currentVehicle_ == nullptr || elapsedTime_ < garageCooldownUntil_) {
        return;
    }
    for (const Garage& garage : world_.garages) {
        if (Vector2DistanceSqr(currentVehicle_->position, garage.position) >
            garage.radius * garage.radius) {
            continue;
        }
        garageCooldownUntil_ = elapsedTime_ + 6.0F;
        const int cost = 200 + static_cast<int>(wantedLevel_) * 250;
        if (money_ < cost) {
            toast_ = "Autoservis: potřebuješ " + std::to_string(cost) + " Kč";
            toastTime_ = 1.4F;
            return;
        }
        money_ -= cost;
        currentVehicle_->health = currentVehicle_->maximumHealth;
        constexpr std::array<Color, 12> colors{{
            {201, 67, 58, 255}, {47, 110, 168, 255}, {216, 216, 216, 255},
            {59, 63, 69, 255}, {79, 143, 74, 255}, {224, 181, 60, 255},
            {138, 90, 168, 255}, {43, 43, 47, 255}, {185, 178, 164, 255},
            {63, 143, 138, 255}, {209, 102, 58, 255}, {108, 122, 138, 255},
        }};
        currentVehicle_->color = colors[random_() % colors.size()];
        const bool clearedWantedLevel = wantedLevel_ > 0.0F;
        wantedLevel_ = 0.0F;
        wantedCooldown_ = 0.0F;
        toast_ = garage.name + "\nOpraveno a přestříkáno" +
            (clearedWantedLevel ? " + čistý rejstřík" : "") + " — " +
            std::to_string(cost) + " Kč";
        toastTime_ = 2.0F;
        return;
    }
}

void Game::updateOnFoot(float deltaTime, Vector2 mouseWorld) {
    const float inputX = static_cast<float>(IsKeyDown(KEY_D) - IsKeyDown(KEY_A));
    const float inputY = static_cast<float>(IsKeyDown(KEY_S) - IsKeyDown(KEY_W));
    if (inputX != 0.0F || inputY != 0.0F) {
        Vector2 direction{inputX + inputY / kIsometricTilt, inputY / kIsometricTilt - inputX};
        direction = Vector2Normalize(direction);
        const float speed = IsKeyDown(KEY_LEFT_SHIFT) ? 5.4F : 2.5F;
        const Vector2 next = Vector2Add(playerPosition_, Vector2Scale(direction, speed * deltaTime));
        if (!world_.isSolid({next.x, playerPosition_.y})) {
            playerPosition_.x = next.x;
        }
        if (!world_.isSolid({playerPosition_.x, next.y})) {
            playerPosition_.y = next.y;
        }
        playerAngle_ = std::atan2(direction.y, direction.x);
    }

    if (IsMouseButtonDown(MOUSE_BUTTON_LEFT)) {
        playerAngle_ = std::atan2(
            mouseWorld.y - playerPosition_.y,
            mouseWorld.x - playerPosition_.x);
    }

    if (IsKeyPressed(KEY_Q)) {
        cycleWeapon(-1);
    }
    if (IsKeyPressed(KEY_E)) {
        cycleWeapon(1);
    }
    if (IsMouseButtonDown(MOUSE_BUTTON_LEFT) || IsKeyDown(KEY_SPACE) ||
        IsKeyDown(KEY_LEFT_CONTROL)) {
        fireWeapon(mouseWorld);
    }

    if (IsKeyPressed(KEY_F) || IsKeyPressed(KEY_ENTER)) {
        enterNearestVehicle();
    }
}

void Game::cycleWeapon(int direction) {
    int index = static_cast<int>(weapon_);
    for (int attempt = 0; attempt < 4; ++attempt) {
        index = (index + direction + 4) % 4;
        if (ammunition_[static_cast<std::size_t>(index)] != 0) {
            weapon_ = static_cast<WeaponType>(index);
            return;
        }
    }
}

void Game::fireWeapon(Vector2 mouseWorld) {
    const WeaponSpecification& specification = weaponSpecification(weapon_);
    int& ammunition = ammunition_[static_cast<std::size_t>(weapon_)];
    if (shotCooldown_ > 0.0F) {
        return;
    }
    if (ammunition == 0) {
        weapon_ = WeaponType::Fists;
        return;
    }
    shotCooldown_ = specification.fireInterval;

    const Vector2 origin = currentVehicle_ != nullptr
        ? currentVehicle_->position
        : playerPosition_;
    float angle = playerAngle_;
    if (Vector2DistanceSqr(mouseWorld, origin) > 0.01F) {
        angle = std::atan2(mouseWorld.y - origin.y, mouseWorld.x - origin.x);
    }
    if (specification.melee) {
        bool hit = false;
        for (Pedestrian& pedestrian : pedestrians_) {
            const float targetAngle = std::atan2(
                pedestrian.position.y - playerPosition_.y,
                pedestrian.position.x - playerPosition_.x);
            const float angleDifference = std::remainder(targetAngle - angle, 2.0F * kPi);
            if (Vector2Distance(pedestrian.position, playerPosition_) < specification.range &&
                std::abs(angleDifference) < 0.9F) {
                pedestrian.health -= specification.damage;
                hit = true;
            }
        }
        if (hit) {
            wantedLevel_ = std::min(5.0F, wantedLevel_ + 0.4F);
            wantedCooldown_ = 18.0F;
        }
        return;
    }

    if (ammunition > 0) {
        --ammunition;
    }
    const float reach = currentVehicle_ != nullptr
        ? vehicleSpecification(currentVehicle_->type).length * 0.6F
        : 1.0F;
    const Vector2 muzzle = Vector2Add(origin, {std::cos(angle) * reach, std::sin(angle) * reach});
    for (int pellet = 0; pellet < specification.pellets; ++pellet) {
        const float spread = (randomUnit(random_) - 0.5F) * specification.spread * 2.0F;
        const float projectileAngle = angle + spread;
        const float speed = specification.projectileSpeed * (0.9F + randomUnit(random_) * 0.2F);
        bullets_.push_back({
            muzzle,
            {std::cos(projectileAngle) * speed, std::sin(projectileAngle) * speed},
            0.6F,
            specification.damage,
            true,
        });
    }
    wantedLevel_ = std::min(5.0F, wantedLevel_ + 0.25F);
    wantedCooldown_ = 18.0F;
    for (Pedestrian& pedestrian : pedestrians_) {
        if (Vector2DistanceSqr(pedestrian.position, muzzle) < 26.0F * 26.0F) {
            pedestrian.panicTime = std::max(pedestrian.panicTime, 5.0F);
        }
    }
}

void Game::updateDriving(float deltaTime) {
    Vehicle& vehicle = *currentVehicle_;
    const VehicleSpecification& specification = vehicleSpecification(vehicle.type);
    const Vector2 forward{std::cos(vehicle.angle), std::sin(vehicle.angle)};
    float forwardSpeed = Vector2DotProduct(vehicle.velocity, forward);
    const float throttle = IsKeyDown(KEY_W) ? 1.0F : 0.0F;
    const float brake = IsKeyDown(KEY_S) ? 1.0F : 0.0F;
    const float steering = static_cast<float>(IsKeyDown(KEY_D) - IsKeyDown(KEY_A));

    Vector2 acceleration = Vector2Scale(
        forward,
        throttle * specification.acceleration * (forwardSpeed < 0.0F ? 1.5F : 1.0F));
    if (brake > 0.0F) {
        const float brakingForce = forwardSpeed > 0.5F
            ? -9.0F * brake
            : -specification.acceleration * 0.5F * brake;
        acceleration = Vector2Add(acceleration, Vector2Scale(forward, brakingForce));
    }

    const float speed = Vector2Length(vehicle.velocity);
    if (speed > 0.02F) {
        const float engineBrake = throttle == 0.0F && brake == 0.0F ? 1.3F : 0.0F;
        const float normalizedSpeed = speed / specification.maximumSpeed;
        const float dragForce = 0.12F * specification.acceleration + engineBrake +
                                specification.acceleration * normalizedSpeed * normalizedSpeed +
                                (IsKeyDown(KEY_SPACE) ? 7.0F : 0.0F);
        acceleration = Vector2Subtract(
            acceleration,
            Vector2Scale(vehicle.velocity, dragForce / speed));
    } else {
        vehicle.velocity = Vector2Scale(vehicle.velocity, 0.9F);
    }

    vehicle.velocity = Vector2Add(vehicle.velocity, Vector2Scale(acceleration, deltaTime));
    forwardSpeed = Vector2DotProduct(vehicle.velocity, forward);
    forwardSpeed = std::clamp(
        forwardSpeed,
        -specification.maximumSpeed * 0.4F,
        specification.maximumSpeed);

    const float steeringAuthority = std::min(1.0F, speed / 6.5F) *
        (1.0F - std::min(0.45F, speed / specification.maximumSpeed * 0.45F));
    vehicle.angle += steering * specification.turnRate * steeringAuthority *
        (forwardSpeed < -0.5F ? -1.0F : 1.0F) * deltaTime;

    const Vector2 newForward{std::cos(vehicle.angle), std::sin(vehicle.angle)};
    const Vector2 newSide{-newForward.y, newForward.x};
    const float lateralSpeed = Vector2DotProduct(vehicle.velocity, newSide);
    const float grip = IsKeyDown(KEY_SPACE) ? 0.30F : specification.grip;
    const float lateralRetention = std::pow(1.0F - grip, deltaTime * 60.0F);
    vehicle.velocity = Vector2Add(
        Vector2Scale(newForward, forwardSpeed),
        Vector2Scale(newSide, lateralSpeed * lateralRetention));

    const float nextX = vehicle.position.x + vehicle.velocity.x * deltaTime;
    const float nextY = vehicle.position.y + vehicle.velocity.y * deltaTime;
    float impactSpeed = 0.0F;
    if (!vehicleBlockedAt(vehicle, nextX, vehicle.position.y)) {
        vehicle.position.x = nextX;
    } else {
        impactSpeed = std::abs(vehicle.velocity.x);
        vehicle.velocity.x *= -0.25F;
    }
    if (!vehicleBlockedAt(vehicle, vehicle.position.x, nextY)) {
        vehicle.position.y = nextY;
    } else {
        impactSpeed = std::max(impactSpeed, std::abs(vehicle.velocity.y));
        vehicle.velocity.y *= -0.25F;
    }
    if (impactSpeed > 5.0F) {
        vehicle.health -= impactSpeed * 1.6F;
    }
    vehicle.position.x = std::clamp(vehicle.position.x, 2.0F, world_.width - 2.0F);
    vehicle.position.y = std::clamp(vehicle.position.y, 2.0F, world_.height - 2.0F);

    playerPosition_ = vehicle.position;
    playerAngle_ = vehicle.angle;

    if (IsKeyPressed(KEY_F) || IsKeyPressed(KEY_ENTER)) {
        playerPosition_ = Vector2Add(
            vehicle.position,
            Vector2Scale({-std::sin(vehicle.angle), std::cos(vehicle.angle)}, 2.0F));
        currentVehicle_ = nullptr;
    }

    if (IsKeyPressed(KEY_LEFT_SHIFT) && hasEmergencyLights(vehicle.type)) {
        vehicle.sirenEnabled = !vehicle.sirenEnabled;
    }
}

bool Game::vehicleBlockedAt(const Vehicle& vehicle, float x, float y) const {
    const VehicleSpecification& specification = vehicleSpecification(vehicle.type);
    const float cosine = std::cos(vehicle.angle);
    const float sine = std::sin(vehicle.angle);
    const float halfLength = specification.length / 2.0F - 0.15F;
    const float halfWidth = specification.width / 2.0F - 0.15F;
    constexpr std::array<Vector2, 8> sampleFactors{{
        {1.0F, 1.0F}, {1.0F, -1.0F}, {-1.0F, -1.0F}, {-1.0F, 1.0F},
        {0.0F, 1.0F}, {0.0F, -1.0F}, {1.0F, 0.0F}, {-1.0F, 0.0F},
    }};
    return std::any_of(sampleFactors.begin(), sampleFactors.end(), [&](Vector2 factor) {
        const float offsetX = factor.x * halfLength;
        const float offsetY = factor.y * halfWidth;
        return world_.isSolid({
            x + cosine * offsetX - sine * offsetY,
            y + sine * offsetX + cosine * offsetY,
        });
    });
}

void Game::updateTraffic(Vehicle& vehicle, float deltaTime) {
    if (vehicle.type == VehicleType::Police && wantedLevel_ > 0.0F) {
        vehicle.sirenEnabled = true;
        const Vector2 target = currentVehicle_ != nullptr
            ? currentVehicle_->position
            : playerPosition_;
        const float desiredAngle = std::atan2(
            target.y - vehicle.position.y,
            target.x - vehicle.position.x);
        const float difference = std::remainder(desiredAngle - vehicle.angle, 2.0F * kPi);
        const VehicleSpecification& specification = vehicleSpecification(vehicle.type);
        vehicle.angle += std::clamp(difference * 1.9F, -1.0F, 1.0F) *
                         specification.turnRate * deltaTime;
        const float distance = Vector2Distance(vehicle.position, target);
        const float desiredSpeed = distance > 9.0F ? specification.maximumSpeed : 8.0F;
        const float speed = std::min(
            desiredSpeed,
            Vector2Length(vehicle.velocity) + specification.acceleration * deltaTime);
        vehicle.velocity = Vector2Scale(
            {std::cos(vehicle.angle), std::sin(vehicle.angle)},
            speed);
        const Vector2 next = Vector2Add(vehicle.position, Vector2Scale(vehicle.velocity, deltaTime));
        if (!vehicleBlockedAt(vehicle, next.x, next.y)) {
            vehicle.position = next;
        }
        if (distance < 4.5F && speed > 9.0F) {
            damagePlayer(24.0F * deltaTime);
        }
        return;
    }
    vehicle.sirenEnabled = false;
    if (vehicle.nodeIndex >= world_.nodes.size()) {
        return;
    }
    const RoadNode& node = world_.nodes[vehicle.nodeIndex];
    const Vector2 target = node.position;
    Vector2 direction = Vector2Subtract(target, vehicle.position);
    const float distance = Vector2Length(direction);
    if (distance < 5.0F) {
        std::vector<std::size_t> candidates;
        for (const std::size_t neighbour : node.neighbours) {
            if (neighbour != vehicle.previousNodeIndex) {
                candidates.push_back(neighbour);
            }
        }
        if (candidates.empty()) {
            candidates = node.neighbours;
        }
        if (!candidates.empty()) {
            vehicle.previousNodeIndex = vehicle.nodeIndex;
            vehicle.nodeIndex = candidates[random_() % candidates.size()];
        }
        return;
    }

    direction = Vector2Scale(direction, 1.0F / distance);
    constexpr float laneOffset = 1.6F;
    const Vector2 laneTarget{
        target.x - direction.y * laneOffset,
        target.y + direction.x * laneOffset,
    };
    const float desiredAngle = std::atan2(
        laneTarget.y - vehicle.position.y,
        laneTarget.x - vehicle.position.x);
    float angleDifference = std::remainder(desiredAngle - vehicle.angle, 2.0F * kPi);

    bool obstacleAhead = false;
    const VehicleSpecification& specification = vehicleSpecification(vehicle.type);
    const Vector2 ahead = Vector2Add(
        vehicle.position,
        Vector2Scale(
            {std::cos(vehicle.angle), std::sin(vehicle.angle)},
            specification.length * 0.5F + 4.0F));
    for (const Vehicle& other : vehicles_) {
        if (&other != &vehicle && other.health > 0.0F &&
            Vector2DistanceSqr(ahead, other.position) < 12.0F) {
            obstacleAhead = true;
            break;
        }
    }
    if (!obstacleAhead) {
        obstacleAhead = std::any_of(
            pedestrians_.begin(),
            pedestrians_.end(),
            [&](const Pedestrian& pedestrian) {
                return pedestrian.health > 0.0F &&
                       Vector2DistanceSqr(ahead, pedestrian.position) < 4.0F;
            });
    }

    const float speed = Vector2Length(vehicle.velocity);
    const float steering = std::clamp(angleDifference * 1.7F, -1.0F, 1.0F);
    const float authority = std::min(1.0F, speed / 6.5F);
    vehicle.angle += steering * specification.turnRate * authority * deltaTime;
    const float desiredSpeed = obstacleAhead ? 0.0F : std::min(13.0F, specification.maximumSpeed);
    const float newSpeed = std::clamp(
        speed + (desiredSpeed > speed ? specification.acceleration : -9.0F) * deltaTime,
        0.0F,
        desiredSpeed);
    vehicle.velocity = Vector2Scale(
        {std::cos(vehicle.angle), std::sin(vehicle.angle)},
        newSpeed);
    const Vector2 next = Vector2Add(vehicle.position, Vector2Scale(vehicle.velocity, deltaTime));
    if (!vehicleBlockedAt(vehicle, next.x, next.y)) {
        vehicle.position = next;
    } else {
        vehicle.velocity = {};
    }
}

void Game::updatePedestrians(float deltaTime) {
    for (Pedestrian& pedestrian : pedestrians_) {
        pedestrian.panicTime = std::max(0.0F, pedestrian.panicTime - deltaTime);
        const Vector2 threat = currentVehicle_ != nullptr
            ? currentVehicle_->position
            : playerPosition_;
        const bool speedingVehicleNearby = currentVehicle_ != nullptr &&
            Vector2Length(currentVehicle_->velocity) > 14.0F &&
            Vector2Distance(pedestrian.position, threat) < 16.0F;
        if (pedestrian.police && wantedLevel_ > 0.0F) {
            const float distance = Vector2Distance(pedestrian.position, threat);
            if (distance > 6.0F) {
                Vector2 direction = Vector2Normalize(Vector2Subtract(threat, pedestrian.position));
                const Vector2 next = Vector2Add(pedestrian.position, Vector2Scale(direction, 4.1F * deltaTime));
                if (!world_.isSolid(next)) pedestrian.position = next;
                pedestrian.angle = std::atan2(direction.y, direction.x);
            }
            pedestrian.shootCooldown -= deltaTime;
            bool lineOfSight = true;
            const int steps = std::min(60, static_cast<int>(distance / 1.5F));
            for (int step = 1; step < steps; ++step) {
                const float blend = static_cast<float>(step) / static_cast<float>(steps);
                if (world_.isSolid(Vector2Lerp(pedestrian.position, threat, blend))) {
                    lineOfSight = false;
                    break;
                }
            }
            if (distance < 34.0F && pedestrian.shootCooldown <= 0.0F && lineOfSight) {
                pedestrian.shootCooldown = 0.55F + randomUnit(random_) * 0.5F;
                const float angle = std::atan2(
                    threat.y - pedestrian.position.y,
                    threat.x - pedestrian.position.x) + (randomUnit(random_) - 0.5F) * 0.12F;
                bullets_.push_back({
                    Vector2Add(pedestrian.position, {std::cos(angle) * 1.2F, std::sin(angle) * 1.2F}),
                    {std::cos(angle) * 140.0F, std::sin(angle) * 140.0F},
                    0.6F, 9.0F, false,
                });
            }
            continue;
        }
        if (pedestrian.panicTime > 0.0F ||
            (wantedLevel_ > 0.0F && Vector2Distance(pedestrian.position, threat) < 20.0F) ||
            speedingVehicleNearby) {
            Vector2 direction = Vector2Normalize(Vector2Subtract(pedestrian.position, threat));
            const Vector2 next = Vector2Add(
                pedestrian.position,
                Vector2Scale(direction, 4.4F * deltaTime));
            if (!world_.isSolid(next)) {
                pedestrian.position = next;
                pedestrian.angle = std::atan2(direction.y, direction.x);
            }
            continue;
        }
        pedestrian.retargetTime -= deltaTime;
        if (pedestrian.retargetTime <= 0.0F ||
            Vector2Distance(pedestrian.position, pedestrian.target) < 2.0F) {
            const float angle = randomUnit(random_) * 2.0F * kPi;
            const float radius = 8.0F + static_cast<float>(random_() % 2500) / 100.0F;
            pedestrian.target = Vector2Add(
                pedestrian.position,
                {std::cos(angle) * radius, std::sin(angle) * radius});
            if (world_.isSolid(pedestrian.target)) {
                pedestrian.target = pedestrian.position;
            }
            pedestrian.retargetTime = 3.0F + static_cast<float>(random_() % 500) / 100.0F;
        }

        Vector2 direction = Vector2Subtract(pedestrian.target, pedestrian.position);
        if (Vector2LengthSqr(direction) > 1.0F) {
            direction = Vector2Normalize(direction);
            pedestrian.angle = std::atan2(direction.y, direction.x);
            const Vector2 next = Vector2Add(
                pedestrian.position,
                Vector2Scale(direction, 1.05F * deltaTime));
            if (!world_.isSolid(next)) {
                pedestrian.position = next;
            }
        }
    }
}

void Game::handleVehiclePedestrianCollisions() {
    for (Vehicle& vehicle : vehicles_) {
        const float speed = Vector2Length(vehicle.velocity);
        if (speed <= 5.0F || vehicle.health <= 0.0F) {
            continue;
        }
        const float radius = vehicleSpecification(vehicle.type).length * 0.5F + 0.3F;
        for (Pedestrian& pedestrian : pedestrians_) {
            if (pedestrian.health <= 0.0F ||
                Vector2DistanceSqr(pedestrian.position, vehicle.position) >= radius * radius) {
                continue;
            }
            pedestrian.health = 0.0F;
            vehicle.health -= 2.0F;
            if (&vehicle == currentVehicle_) {
                ++kills_;
                wantedLevel_ = std::min(5.0F, wantedLevel_ + 1.0F);
                wantedCooldown_ = 22.0F;
            }
        }
    }
    pedestrians_.erase(
        std::remove_if(
            pedestrians_.begin(), pedestrians_.end(),
            [](const Pedestrian& pedestrian) { return pedestrian.health <= 0.0F; }),
        pedestrians_.end());
}

void Game::handleVehicleCollisions() {
    for (std::size_t i = 0; i < vehicles_.size(); ++i) {
        Vehicle& first = vehicles_[i];
        if (first.health <= 0.0F) continue;
        const auto& firstSpec = vehicleSpecification(first.type);
        for (std::size_t j = i + 1; j < vehicles_.size(); ++j) {
            Vehicle& second = vehicles_[j];
            if (second.health <= 0.0F) continue;
            const auto& secondSpec = vehicleSpecification(second.type);
            const float firstRadius = firstSpec.length * 0.42F;
            const float secondRadius = secondSpec.length * 0.42F;
            Vector2 separation = Vector2Subtract(second.position, first.position);
            const float distanceSquared = Vector2LengthSqr(separation);
            const float combinedRadius = firstRadius + secondRadius;
            if (distanceSquared >= combinedRadius * combinedRadius || distanceSquared < 1.0e-4F) continue;
            const float distance = std::sqrt(distanceSquared);
            const Vector2 normal = Vector2Scale(separation, 1.0F / distance);
            const float push = (combinedRadius - distance) * 0.5F;
            const float totalMass = firstSpec.mass + secondSpec.mass;
            first.position = Vector2Subtract(first.position,
                Vector2Scale(normal, push * secondSpec.mass / totalMass * 2.0F));
            second.position = Vector2Add(second.position,
                Vector2Scale(normal, push * firstSpec.mass / totalMass * 2.0F));
            const float relativeVelocity = Vector2DotProduct(
                Vector2Subtract(second.velocity, first.velocity), normal);
            if (relativeVelocity >= 0.0F) continue;
            const float impulse = -relativeVelocity * 0.9F;
            first.velocity = Vector2Subtract(first.velocity,
                Vector2Scale(normal, impulse * secondSpec.mass / totalMass));
            second.velocity = Vector2Add(second.velocity,
                Vector2Scale(normal, impulse * firstSpec.mass / totalMass));
            const float damage = std::abs(relativeVelocity) * 1.5F;
            if (damage > 3.0F) {
                first.health -= damage * secondSpec.mass / totalMass * 2.0F;
                second.health -= damage * firstSpec.mass / totalMass * 2.0F;
                if (&first == currentVehicle_ || &second == currentVehicle_) {
                    float playerDamage = damage * 0.25F;
                    const float absorbed = std::min(armour_, playerDamage * 0.7F);
                    armour_ -= absorbed;
                    health_ = std::max(0.0F, health_ - playerDamage + absorbed);
                }
            }
        }
    }
}

void Game::updateBullets(float deltaTime) {
    for (Bullet& bullet : bullets_) {
        bullet.lifetime -= deltaTime;
        bullet.position = Vector2Add(bullet.position, Vector2Scale(bullet.velocity, deltaTime));
        if (world_.isSolid(bullet.position)) {
            bullet.lifetime = 0.0F;
            addSparks(bullet.position);
        }
        if (!bullet.firedByPlayer) {
            const Vector2 target = currentVehicle_ != nullptr
                ? currentVehicle_->position
                : playerPosition_;
            const float radius = currentVehicle_ != nullptr
                ? vehicleSpecification(currentVehicle_->type).length * 0.42F
                : 0.55F;
            if (Vector2DistanceSqr(target, bullet.position) < radius * radius) {
                if (currentVehicle_ != nullptr) {
                    currentVehicle_->health -= bullet.damage * 0.6F;
                    damagePlayer(bullet.damage * 0.25F);
                } else {
                    damagePlayer(bullet.damage);
                }
                bullet.lifetime = 0.0F;
            }
            continue;
        }
        for (Pedestrian& pedestrian : pedestrians_) {
            if (pedestrian.health > 0.0F &&
                Vector2DistanceSqr(pedestrian.position, bullet.position) < 0.45F) {
                pedestrian.health -= bullet.damage;
                bullet.lifetime = 0.0F;
                if (pedestrian.health <= 0.0F) {
                    wantedLevel_ = std::min(5.0F, wantedLevel_ + 1.0F);
                    wantedCooldown_ = 22.0F;
                }
                break;
            }
        }
        for (Vehicle& vehicle : vehicles_) {
            const float radius = vehicleSpecification(vehicle.type).length * 0.45F;
            if (Vector2DistanceSqr(vehicle.position, bullet.position) < radius * radius) {
                vehicle.health -= bullet.damage * 0.55F;
                bullet.lifetime = 0.0F;
                break;
            }
        }
    }

    bullets_.erase(
        std::remove_if(bullets_.begin(), bullets_.end(), [](const Bullet& bullet) {
            return bullet.lifetime <= 0.0F;
        }),
        bullets_.end());
    pedestrians_.erase(
        std::remove_if(
            pedestrians_.begin(),
            pedestrians_.end(),
            [](const Pedestrian& pedestrian) { return pedestrian.health <= 0.0F; }),
        pedestrians_.end());
}

void Game::updateVehicleDamage(float deltaTime) {
    for (Vehicle& vehicle : vehicles_) {
        if (vehicle.destroyed) {
            vehicle.burningTime -= deltaTime;
            if (vehicle.burningTime > 0.0F && randomUnit(random_) < 0.5F) {
                particles_.push_back({
                    vehicle.position,
                    {(randomUnit(random_) - 0.5F) * 2.0F, (randomUnit(random_) - 0.5F) * 2.0F},
                    0.6F, 2.4F, 0.7F, 0.7F, 0.8F,
                    randomUnit(random_) < 0.5F ? Color{255, 155, 58, 255} : Color{255, 208, 90, 255},
                    ParticleType::Fire,
                });
            }
            continue;
        }
        if (vehicle.health < vehicle.maximumHealth * 0.32F) {
            particles_.push_back({
                vehicle.position,
                {(randomUnit(random_) - 0.5F) * 1.6F, (randomUnit(random_) - 0.5F) * 1.6F},
                0.8F, 1.8F, 1.3F, 1.3F, 0.5F,
                vehicle.health < vehicle.maximumHealth * 0.15F
                    ? Color{58, 58, 63, 255} : Color{143, 146, 152, 255},
                ParticleType::Smoke,
            });
            vehicle.health -= deltaTime * 5.0F;
        }
        if (vehicle.health <= 0.0F) explodeVehicle(vehicle);
    }
}

void Game::explodeVehicle(Vehicle& vehicle) {
    if (vehicle.destroyed) return;
    vehicle.destroyed = true;
    vehicle.health = 0.0F;
    vehicle.burningTime = 2.4F;
    vehicle.velocity = {};
    for (int i = 0; i < 34; ++i) {
        const float angle = randomUnit(random_) * 2.0F * kPi;
        const float speed = 3.0F + randomUnit(random_) * 16.0F;
        const float lifetime = 0.35F + randomUnit(random_) * 0.5F;
        particles_.push_back({
            vehicle.position, {std::cos(angle) * speed, std::sin(angle) * speed},
            0.6F, 4.0F, lifetime, lifetime, 0.6F + randomUnit(random_) * 0.8F,
            randomUnit(random_) < 0.6F ? Color{255, 138, 42, 255} : Color{255, 224, 122, 255},
            ParticleType::Fire,
        });
    }
    for (Pedestrian& pedestrian : pedestrians_) {
        if (Vector2DistanceSqr(pedestrian.position, vehicle.position) < 81.0F) {
            pedestrian.health = 0.0F;
        }
    }
    if (&vehicle == currentVehicle_) {
        currentVehicle_ = nullptr;
        damagePlayer(200.0F);
    }
}

void Game::addSparks(Vector2 position) {
    for (int i = 0; i < 4; ++i) {
        const float angle = randomUnit(random_) * 2.0F * kPi;
        particles_.push_back({
            position, {std::cos(angle) * 8.0F, std::sin(angle) * 8.0F},
            0.8F, 2.0F, 0.18F, 0.18F, 0.18F, {255, 217, 138, 255}, ParticleType::Spark,
        });
    }
}

void Game::updateParticles(float deltaTime) {
    for (Particle& particle : particles_) {
        particle.position = Vector2Add(particle.position, Vector2Scale(particle.velocity, deltaTime));
        particle.height += particle.verticalVelocity * deltaTime;
        particle.velocity = Vector2Scale(particle.velocity, 0.95F);
        if (particle.type == ParticleType::Smoke) {
            particle.size += deltaTime * 1.6F;
            particle.verticalVelocity += deltaTime * 0.6F;
        } else if (particle.type == ParticleType::Fire) {
            particle.verticalVelocity += deltaTime * 1.2F;
        }
        particle.lifetime -= deltaTime;
    }
    particles_.erase(
        std::remove_if(particles_.begin(), particles_.end(),
            [](const Particle& particle) { return particle.lifetime <= 0.0F; }),
        particles_.end());
}

void Game::managePopulation(float deltaTime) {
    populationTimer_ -= deltaTime;
    if (populationTimer_ > 0.0F) return;
    populationTimer_ = 0.3F;
    const Vector2 focus = currentVehicle_ != nullptr ? currentVehicle_->position : playerPosition_;

    std::vector<std::size_t> ringNodes;
    for (std::size_t i = 0; i < world_.nodes.size(); ++i) {
        const float distance = Vector2Distance(world_.nodes[i].position, focus);
        if (!world_.nodes[i].neighbours.empty() && distance > 70.0F && distance < 180.0F) {
            ringNodes.push_back(i);
        }
    }
    for (Vehicle& vehicle : vehicles_) {
        if (&vehicle == currentVehicle_ || vehicle.type == VehicleType::Police ||
            Vector2DistanceSqr(vehicle.position, focus) < 320.0F * 320.0F || ringNodes.empty()) {
            continue;
        }
        const std::size_t nodeIndex = ringNodes[random_() % ringNodes.size()];
        vehicle.position = world_.nodes[nodeIndex].position;
        vehicle.nodeIndex = nodeIndex;
        vehicle.previousNodeIndex = nodeIndex;
        vehicle.velocity = {};
        vehicle.autonomous = true;
        vehicle.destroyed = false;
        vehicle.health = vehicle.maximumHealth;
    }
    for (Pedestrian& pedestrian : pedestrians_) {
        if (pedestrian.police || Vector2DistanceSqr(pedestrian.position, focus) < 320.0F * 320.0F) {
            continue;
        }
        const float angle = randomUnit(random_) * 2.0F * kPi;
        const float radius = 70.0F + randomUnit(random_) * 110.0F;
        const Vector2 candidate = Vector2Add(
            focus, {std::cos(angle) * radius, std::sin(angle) * radius});
        if (!world_.isSolid(candidate)) {
            pedestrian.position = candidate;
            pedestrian.target = candidate;
            pedestrian.health = 40.0F;
        }
    }
}

void Game::collectPickups(float deltaTime) {
    for (Pickup& pickup : pickups_) {
        if (pickup.cooldown > 0.0F) {
            pickup.cooldown -= deltaTime;
            continue;
        }
        if (Vector2DistanceSqr(pickup.position, playerPosition_) > 6.25F) {
            continue;
        }
        switch (pickup.type) {
            case PickupType::Health:
                if (health_ >= 100.0F) continue;
                health_ = 100.0F;
                toast_ = "Zdraví doplněno";
                break;
            case PickupType::Armour:
                if (armour_ >= 100.0F) continue;
                armour_ = 100.0F;
                toast_ = "Neprůstřelná vesta";
                break;
            case PickupType::Pistol:
                ammunition_[1] += 40; weapon_ = WeaponType::Pistol; toast_ = "Pistole +40"; break;
            case PickupType::SubmachineGun:
                ammunition_[2] += 120; weapon_ = WeaponType::SubmachineGun; toast_ = "Samopal +120"; break;
            case PickupType::Shotgun:
                ammunition_[3] += 24; weapon_ = WeaponType::Shotgun; toast_ = "Brokovnice +24"; break;
            case PickupType::Money: {
                const int amount = 150 + static_cast<int>(random_() % 700);
                money_ += amount; toast_ = "+" + std::to_string(amount) + " Kč"; break;
            }
        }
        pickup.cooldown = 26.0F;
        toastTime_ = 1.5F;
    }
}

void Game::enterNearestVehicle() {
    Vehicle* nearest = nullptr;
    float bestDistance = 5.0F;
    for (Vehicle& vehicle : vehicles_) {
        const float distance = Vector2Distance(vehicle.position, playerPosition_);
        if (distance < bestDistance) {
            bestDistance = distance;
            nearest = &vehicle;
        }
    }
    if (nearest == nullptr) {
        return;
    }
    currentVehicle_ = nearest;
    nearest->autonomous = false;
    toast_ = "Vehicle acquired";
    toastTime_ = 1.5F;
    wantedLevel_ = std::min(5.0F, wantedLevel_ + 1.0F);
    wantedCooldown_ = 18.0F;
}

std::vector<std::pair<std::size_t, std::size_t>> Game::nearbyRoadPoints(float radius) const {
    std::vector<std::pair<std::size_t, std::size_t>> points;
    for (std::size_t roadIndex = 0; roadIndex < world_.roads.size(); ++roadIndex) {
        const Road& road = world_.roads[roadIndex];
        if (road.roadClass > 7) {
            continue;
        }
        for (std::size_t pointIndex = 0; pointIndex + 1 < road.points.size(); ++pointIndex) {
            if (Vector2Distance(road.points[pointIndex], world_.spawn) < radius) {
                points.emplace_back(roadIndex, pointIndex);
            }
        }
    }
    return points;
}

void Game::spawnVehicles() {
    vehicles_.reserve(64);
    constexpr std::array<Color, 8> colors{{
        RED, BLUE, BEIGE, DARKGREEN, GRAY, MAROON, GOLD, SKYBLUE,
    }};
    constexpr std::array civilianTypes{
        VehicleType::Sedan, VehicleType::Hatchback, VehicleType::Hatchback,
        VehicleType::Classic, VehicleType::Sport, VehicleType::Van,
        VehicleType::Truck, VehicleType::Bus, VehicleType::Taxi,
        VehicleType::Sedan, VehicleType::Hatchback, VehicleType::Classic,
        VehicleType::Sedan,
    };
    const auto candidates = nearbyRoadPoints(260.0F);
    for (int i = 0; i < 40 && !candidates.empty(); ++i) {
        const auto [roadIndex, pointIndex] = candidates[random_() % candidates.size()];
        const Road& road = world_.roads[roadIndex];
        Vehicle vehicle;
        vehicle.type = civilianTypes[static_cast<std::size_t>(i) % civilianTypes.size()];
        const VehicleSpecification& specification = vehicleSpecification(vehicle.type);
        vehicle.health = specification.health;
        vehicle.maximumHealth = specification.health;
        vehicle.roadIndex = roadIndex;
        vehicle.targetPoint = pointIndex + 1;
        vehicle.position = road.points[pointIndex];
        const Vector2 target = road.points[pointIndex + 1];
        vehicle.angle = std::atan2(
            target.y - vehicle.position.y,
            target.x - vehicle.position.x);
        vehicle.color = colors[random_() % colors.size()];
        if (vehicle.type == VehicleType::Taxi) {
            vehicle.color = {245, 197, 49, 255};
        } else if (vehicle.type == VehicleType::Bus) {
            vehicle.color = {201, 64, 64, 255};
        }
        vehicle.autonomous = i > 7;
        float nearestDistance = 1.0e9F;
        for (std::size_t nodeIndex = 0; nodeIndex < world_.nodes.size(); ++nodeIndex) {
            if (world_.nodes[nodeIndex].neighbours.empty()) {
                continue;
            }
            const float distance = Vector2DistanceSqr(
                world_.nodes[nodeIndex].position,
                vehicle.position);
            if (distance < nearestDistance) {
                nearestDistance = distance;
                vehicle.nodeIndex = nodeIndex;
                vehicle.previousNodeIndex = nodeIndex;
            }
        }
        vehicles_.push_back(vehicle);
    }
}

void Game::updateWantedLevel(float deltaTime) {
    policeSpawnCooldown_ -= deltaTime;
    const int desiredPolice = static_cast<int>(std::ceil(wantedLevel_));
    const int policeCount = static_cast<int>(std::count_if(
        vehicles_.begin(),
        vehicles_.end(),
        [](const Vehicle& vehicle) {
            return vehicle.type == VehicleType::Police && vehicle.health > 0.0F;
        }));
    const int officerCount = static_cast<int>(std::count_if(
        pedestrians_.begin(), pedestrians_.end(),
        [](const Pedestrian& pedestrian) { return pedestrian.police && pedestrian.health > 0.0F; }));
    if (wantedLevel_ > 0.0F && policeSpawnCooldown_ <= 0.0F) {
        if (policeCount < std::min(6, desiredPolice)) spawnPoliceVehicle();
        if (officerCount < std::min(8, desiredPolice * 2 - 1)) spawnPoliceOfficer();
        policeSpawnCooldown_ = 1.4F;
    }
    if (wantedLevel_ > 0.0F && currentVehicle_ == nullptr) {
        const bool officerClose = std::any_of(
            pedestrians_.begin(), pedestrians_.end(),
            [&](const Pedestrian& pedestrian) {
                return pedestrian.police && pedestrian.health > 0.0F &&
                       Vector2DistanceSqr(pedestrian.position, playerPosition_) < 9.0F;
            });
        bustProgress_ = officerClose ? bustProgress_ + deltaTime : 0.0F;
        if (bustProgress_ > 1.3F) beginDownState(true);
    }
}

void Game::spawnPoliceOfficer() {
    Pedestrian officer;
    officer.position = randomFreePosition(70.0F, 180.0F);
    officer.target = playerPosition_;
    officer.police = true;
    officer.health = 60.0F;
    officer.shirt = {31, 58, 95, 255};
    officer.trousers = {32, 36, 46, 255};
    officer.shootCooldown = randomUnit(random_);
    pedestrians_.push_back(officer);
}

void Game::damagePlayer(float damage, bool busted) {
    if (down_) return;
    const float absorbed = std::min(armour_, damage * 0.7F);
    armour_ -= absorbed;
    health_ -= damage - absorbed;
    if (health_ <= 0.0F) {
        health_ = 0.0F;
        beginDownState(busted);
    }
}

void Game::beginDownState(bool busted) {
    if (down_) return;
    down_ = true;
    downWasBust_ = busted;
    downTimer_ = 2.6F;
    bustProgress_ = 0.0F;
    const Vector2 position = currentVehicle_ != nullptr ? currentVehicle_->position : playerPosition_;
    const char* wantedPoi = busted ? "police" : "medical";
    float nearestDistance = 1.0e9F;
    std::string location = busted ? "Policie" : "Poliklinika";
    respawnPosition_ = world_.spawn;
    for (const PointOfInterest& poi : world_.pointsOfInterest) {
        if (poi.type != wantedPoi) continue;
        const float distance = Vector2DistanceSqr(poi.position, position);
        if (distance < nearestDistance) {
            nearestDistance = distance;
            respawnPosition_ = poi.position;
            if (!poi.name.empty()) location = poi.name;
        }
    }
    const int fee = static_cast<int>(money_ * (busted ? 0.25F : 0.15F));
    money_ = std::max(0, money_ - fee);
    currentVehicle_ = nullptr;
    downTitle_ = busted ? "BUSTED" : "WASTED";
    downMessage_ = std::string(busted ? "Policie tě sebrala" : "Probral ses") +
        " — " + location + " — pokuta " + std::to_string(fee) + " Kč";
}

void Game::respawnPlayer() {
    playerPosition_ = respawnPosition_;
    for (int i = 0; i < 30 && world_.isSolid(playerPosition_); ++i) {
        playerPosition_ = Vector2Add(playerPosition_, {2.0F, 2.0F});
    }
    cameraPosition_ = playerPosition_;
    health_ = 100.0F;
    armour_ = 0.0F;
    wantedLevel_ = 0.0F;
    wantedCooldown_ = 0.0F;
    if (downWasBust_) {
        ammunition_[2] = 0;
        ammunition_[3] = 0;
        weapon_ = WeaponType::Pistol;
    }
    down_ = false;
}

void Game::spawnPoliceVehicle() {
    const Vector2 focus = currentVehicle_ != nullptr
        ? currentVehicle_->position
        : playerPosition_;
    std::vector<std::size_t> candidates;
    for (std::size_t i = 0; i < world_.nodes.size(); ++i) {
        const float distance = Vector2Distance(world_.nodes[i].position, focus);
        if (!world_.nodes[i].neighbours.empty() && distance > 80.0F && distance < 180.0F) {
            candidates.push_back(i);
        }
    }
    if (candidates.empty()) return;
    const std::size_t nodeIndex = candidates[random_() % candidates.size()];
    Vehicle vehicle;
    vehicle.type = VehicleType::Police;
    const auto& specification = vehicleSpecification(vehicle.type);
    vehicle.health = specification.health;
    vehicle.maximumHealth = specification.health;
    vehicle.color = {233, 237, 242, 255};
    vehicle.position = world_.nodes[nodeIndex].position;
    vehicle.nodeIndex = nodeIndex;
    vehicle.previousNodeIndex = nodeIndex;
    vehicle.autonomous = true;
    vehicle.sirenEnabled = true;
    vehicles_.push_back(vehicle);
}

Vector2 Game::randomFreePosition(float minimumRadius, float maximumRadius) {
    for (int attempt = 0; attempt < 200; ++attempt) {
        const float angle = randomUnit(random_) * 2.0F * kPi;
        const float radius = minimumRadius + randomUnit(random_) * (maximumRadius - minimumRadius);
        const Vector2 position = Vector2Add(
            world_.spawn,
            {std::cos(angle) * radius, std::sin(angle) * radius});
        if (!world_.isSolid(position)) {
            return position;
        }
    }
    return world_.spawn;
}

void Game::spawnPedestrians() {
    constexpr std::array<Color, 6> shirts{{
        {209, 80, 63, 255}, {61, 111, 168, 255}, {224, 192, 74, 255},
        {79, 154, 82, 255}, {182, 176, 164, 255}, {132, 75, 155, 255},
    }};
    constexpr std::array<Color, 4> trousers{{
        {51, 56, 74, 255}, {74, 74, 74, 255},
        {90, 70, 52, 255}, {44, 58, 44, 255},
    }};
    for (int i = 0; i < 55; ++i) {
        Pedestrian pedestrian;
        pedestrian.position = randomFreePosition(15.0F, 230.0F);
        pedestrian.target = randomFreePosition(10.0F, 230.0F);
        pedestrian.shirt = shirts[random_() % shirts.size()];
        pedestrian.trousers = trousers[random_() % trousers.size()];
        pedestrians_.push_back(pedestrian);
    }
}

void Game::spawnPickups() {
    for (int i = 0; i < 46; ++i) {
        pickups_.push_back({
            randomFreePosition(20.0F, 240.0F),
            static_cast<PickupType>(i % 6),
            0.0F,
        });
    }
    pickups_.push_back({Vector2Add(world_.spawn, {4.0F, 3.0F}), PickupType::Armour, 0.0F});
    pickups_.push_back({Vector2Add(world_.spawn, {-4.0F, 5.0F}), PickupType::SubmachineGun, 0.0F});
}

}  // namespace praha
