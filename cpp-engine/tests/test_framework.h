#pragma once
// Tiny dependency-free test harness for the MediQueue C++ engine.
// TEST_CASE(name) registers a function; CHECK / CHECK_EQ / CHECK_THROWS_CODE
// record failures without aborting, so every test case runs to the end.

#include "mediqueue/core/EngineError.h"

#include <functional>
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

namespace mqtest {

struct TestCase {
  std::string name;
  std::function<void()> fn;
};

inline std::vector<TestCase>& registry() {
  static std::vector<TestCase> cases;
  return cases;
}
inline int& failureCount() {
  static int count = 0;
  return count;
}
inline int& checkCount() {
  static int count = 0;
  return count;
}

struct Registrar {
  Registrar(const char* name, std::function<void()> fn) {
    registry().push_back(TestCase{name, std::move(fn)});
  }
};

inline void reportFailure(const char* file, int line, const std::string& message) {
  ++failureCount();
  std::cout << "      FAIL " << file << ":" << line << "  " << message << "\n";
}

inline void check(bool condition, const char* expr, const char* file, int line) {
  ++checkCount();
  if (!condition) reportFailure(file, line, std::string("CHECK(") + expr + ")");
}

template <typename A, typename B>
inline void checkEqual(const A& actual, const B& expected, const char* actualExpr,
                       const char* expectedExpr, const char* file, int line) {
  ++checkCount();
  if (!(actual == expected)) {
    std::ostringstream message;
    message << "CHECK_EQ(" << actualExpr << ", " << expectedExpr << ")  actual=[" << actual
            << "]  expected=[" << expected << "]";
    reportFailure(file, line, message.str());
  }
}

}  // namespace mqtest

#define TEST_CASE(name)                                     \
  static void name();                                       \
  static ::mqtest::Registrar name##_registrar(#name, name); \
  static void name()

#define CHECK(condition) \
  ::mqtest::check(static_cast<bool>(condition), #condition, __FILE__, __LINE__)

#define CHECK_EQ(actual, expected) \
  ::mqtest::checkEqual((actual), (expected), #actual, #expected, __FILE__, __LINE__)

#define CHECK_THROWS_CODE(expression, expectedCode)                                                          \
  do {                                                                                                        \
    bool threw_ = false;                                                                                      \
    std::string code_;                                                                                        \
    try {                                                                                                     \
      (void)(expression);                                                                                     \
    } catch (const ::mediqueue::EngineError& err_) {                                                          \
      threw_ = true;                                                                                          \
      code_ = err_.code();                                                                                    \
    }                                                                                                         \
    ++::mqtest::checkCount();                                                                                 \
    if (!threw_) {                                                                                            \
      ::mqtest::reportFailure(__FILE__, __LINE__,                                                             \
                              std::string("expected EngineError ") + (expectedCode) + " from " #expression); \
    } else if (code_ != (expectedCode)) {                                                                     \
      ::mqtest::reportFailure(__FILE__, __LINE__,                                                             \
                              std::string("expected error code ") + (expectedCode) + " but got " + code_);   \
    }                                                                                                         \
  } while (false)
