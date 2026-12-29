#pragma once
// EngineError - one exception type carrying a stable machine-readable code.
// ProtocolHandler converts it into the structured JSON error response.

#include <stdexcept>
#include <string>
#include <utility>

namespace mediqueue {

class EngineError : public std::runtime_error {
public:
  EngineError(std::string code, const std::string& message)
      : std::runtime_error(message), code_(std::move(code)) {}

  const std::string& code() const noexcept { return code_; }

private:
  std::string code_;
};

// Error codes used by the engine (shared with the Node.js client and docs).
namespace error_codes {
inline constexpr const char* kInvalidJson = "INVALID_JSON";
inline constexpr const char* kInvalidRequest = "INVALID_REQUEST";
inline constexpr const char* kUnknownCommand = "UNKNOWN_COMMAND";
inline constexpr const char* kValidationError = "VALIDATION_ERROR";
inline constexpr const char* kInvalidPriority = "INVALID_PRIORITY";
inline constexpr const char* kInvalidDepartment = "INVALID_DEPARTMENT";
inline constexpr const char* kDepartmentMismatch = "DEPARTMENT_MISMATCH";
inline constexpr const char* kDuplicateEntry = "DUPLICATE_ENTRY";
inline constexpr const char* kEntryNotFound = "ENTRY_NOT_FOUND";
inline constexpr const char* kQueueEmpty = "QUEUE_EMPTY";
inline constexpr const char* kInternalError = "INTERNAL_ERROR";
}  // namespace error_codes

}  // namespace mediqueue
