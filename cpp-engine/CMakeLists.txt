cmake_minimum_required(VERSION 3.16)
project(mediqueue_engine VERSION 1.0.0 LANGUAGES CXX)

# ---------------------------------------------------------------------------
# MediQueue C++17 patient scheduling engine
#   mediqueue_core          static library: models, MaxHeap, DepartmentQueueManager, ProtocolHandler
#   mediqueue_engine        persistent NDJSON executable (stdin/stdout)
#   mediqueue_engine_tests  unit + randomized test executable (CTest)
# ---------------------------------------------------------------------------

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
  set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type" FORCE)
endif()

# nlohmann/json v3.11.3 (single header, MIT) is vendored in third_party/ so the
# build never needs network access. It is consumed here as an interface target.
set(MEDIQUEUE_JSON_INCLUDE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/third_party")
if(NOT EXISTS "${MEDIQUEUE_JSON_INCLUDE_DIR}/nlohmann/json.hpp")
  message(FATAL_ERROR "Missing third_party/nlohmann/json.hpp. Restore the vendored header (v3.11.3).")
endif()
add_library(mediqueue_json INTERFACE)
target_include_directories(mediqueue_json SYSTEM INTERFACE "${MEDIQUEUE_JSON_INCLUDE_DIR}")

add_library(mediqueue_core STATIC
  src/models/PatientQueueEntry.cpp
  src/heap/MaxHeap.cpp
  src/queue/DepartmentQueueManager.cpp
  src/protocol/ProtocolHandler.cpp
)
target_include_directories(mediqueue_core PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/include")
target_link_libraries(mediqueue_core PUBLIC mediqueue_json)

if(MSVC)
  target_compile_options(mediqueue_core PRIVATE /W4 /permissive-)
else()
  target_compile_options(mediqueue_core PRIVATE -Wall -Wextra -Wpedantic)
endif()

add_executable(mediqueue_engine src/main.cpp)
target_link_libraries(mediqueue_engine PRIVATE mediqueue_core)

if(MSVC)
  target_compile_options(mediqueue_engine PRIVATE /W4 /permissive-)
else()
  target_compile_options(mediqueue_engine PRIVATE -Wall -Wextra -Wpedantic)
endif()

# Always place the executable directly in the build directory so the Node.js
# backend finds it at cpp-engine/build/mediqueue_engine(.exe).
foreach(cfg DEBUG RELEASE RELWITHDEBINFO MINSIZEREL)
  set_target_properties(mediqueue_engine PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY_${cfg} "${CMAKE_BINARY_DIR}")
endforeach()
set_target_properties(mediqueue_engine PROPERTIES
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}")

enable_testing()
add_subdirectory(tests)
