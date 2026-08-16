cmake_minimum_required(VERSION 3.20)
project(praha_free_roam VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

include(FetchContent)
set(BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(BUILD_GAMES OFF CACHE BOOL "" FORCE)
FetchContent_Declare(raylib
  GIT_REPOSITORY https://github.com/raysan5/raylib.git
  GIT_TAG 5.5
  GIT_SHALLOW TRUE)
FetchContent_MakeAvailable(raylib)

add_executable(praha-free-roam
  src/main.cpp
  src/game/Game.cpp
  src/game/VehicleTypes.cpp
  src/game/WeaponTypes.cpp
  src/rendering/Renderer.cpp
  src/world/Geometry.cpp
  src/world/World.cpp)
target_include_directories(praha-free-roam PRIVATE src)
target_include_directories(praha-free-roam SYSTEM PRIVATE "${raylib_SOURCE_DIR}/src")
target_link_libraries(praha-free-roam PRIVATE raylib)
target_compile_definitions(praha-free-roam PRIVATE GAME_VERSION="${PROJECT_VERSION}")

if(MSVC)
  target_compile_options(praha-free-roam PRIVATE /W4 /permissive-)
else()
  target_compile_options(praha-free-roam PRIVATE -Wall -Wextra -Wpedantic)
endif()

if(APPLE)
  target_link_libraries(praha-free-roam PRIVATE "-framework IOKit" "-framework Cocoa" "-framework OpenGL")
elseif(UNIX)
  target_link_libraries(praha-free-roam PRIVATE m pthread dl)
endif()

add_custom_command(TARGET praha-free-roam POST_BUILD
  COMMAND ${CMAKE_COMMAND} -E make_directory "$<TARGET_FILE_DIR:praha-free-roam>/data"
  COMMAND ${CMAKE_COMMAND} -E copy_if_different
          "${CMAKE_SOURCE_DIR}/data/prague13.json"
          "$<TARGET_FILE_DIR:praha-free-roam>/data/prague13.json")

install(TARGETS praha-free-roam
  RUNTIME DESTINATION . COMPONENT Runtime
  BUNDLE DESTINATION . COMPONENT Runtime)
install(FILES data/prague13.json DESTINATION data COMPONENT Runtime)

include(CTest)
if(BUILD_TESTING)
  add_executable(geometry-tests
    tests/GeometryTests.cpp
    src/world/Geometry.cpp
    src/game/VehicleTypes.cpp
    src/game/WeaponTypes.cpp)
  target_include_directories(geometry-tests PRIVATE src)
  target_include_directories(geometry-tests SYSTEM PRIVATE "${raylib_SOURCE_DIR}/src")
  if(MSVC)
    target_compile_options(geometry-tests PRIVATE /W4 /permissive-)
  else()
    target_compile_options(geometry-tests PRIVATE -Wall -Wextra -Wpedantic)
  endif()
  add_test(NAME geometry-tests COMMAND geometry-tests)
endif()
