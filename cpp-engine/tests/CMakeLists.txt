add_executable(mediqueue_engine_tests
  test_main.cpp
  test_max_heap.cpp
  test_department_manager.cpp
  test_protocol.cpp
  test_randomized.cpp
  test_scenarios.cpp
)
target_link_libraries(mediqueue_engine_tests PRIVATE mediqueue_core)
target_include_directories(mediqueue_engine_tests PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}")

if(MSVC)
  target_compile_options(mediqueue_engine_tests PRIVATE /W4 /permissive-)
else()
  target_compile_options(mediqueue_engine_tests PRIVATE -Wall -Wextra -Wpedantic)
endif()

foreach(cfg DEBUG RELEASE RELWITHDEBINFO MINSIZEREL)
  set_target_properties(mediqueue_engine_tests PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY_${cfg} "${CMAKE_BINARY_DIR}")
endforeach()
set_target_properties(mediqueue_engine_tests PROPERTIES
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}")

add_test(NAME mediqueue_engine_tests COMMAND mediqueue_engine_tests)
