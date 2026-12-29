// Test runner: executes every registered TEST_CASE and prints a summary.
#include "test_framework.h"

namespace mqtest {

int runAll() {
  int passedCases = 0;
  int failedCases = 0;

  for (const TestCase& testCase : registry()) {
    const int failuresBefore = failureCount();
    std::cout << "[ RUN  ] " << testCase.name << "\n";
    try {
      testCase.fn();
    } catch (const std::exception& err) {
      reportFailure(__FILE__, __LINE__, std::string("unexpected exception: ") + err.what());
    } catch (...) {
      reportFailure(__FILE__, __LINE__, "unexpected unknown exception");
    }
    if (failureCount() == failuresBefore) {
      std::cout << "[  OK  ] " << testCase.name << "\n";
      ++passedCases;
    } else {
      std::cout << "[ FAIL ] " << testCase.name << "\n";
      ++failedCases;
    }
  }

  std::cout << "\n"
            << passedCases << " test case(s) passed, " << failedCases << " failed. "
            << checkCount() << " checks executed, " << failureCount() << " failed.\n";
  if (failedCases == 0) std::cout << "ALL C++ ENGINE TESTS PASSED\n";
  return failedCases == 0 ? 0 : 1;
}

}  // namespace mqtest

int main() {
  return mqtest::runAll();
}
