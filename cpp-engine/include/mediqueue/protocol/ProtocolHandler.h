#pragma once
// ProtocolHandler - newline-delimited JSON (NDJSON) command processor.
//
// Transport: one JSON request per stdin line -> one JSON response per stdout line.
//
// Request:
//   { "id": "<unique request id (string or integer)>", "command": "<name>", "payload": { ... } }
//
// Success response:
//   { "id": <same id>, "success": true, "result": { ... } }
//
// Error response:
//   { "id": <same id or null>, "success": false, "error": { "code": "...", "message": "..." } }
//
// Commands: health, insert, peek, extract, update_priority, remove, contains,
// list_ordered, heap_snapshot, rebuild, reset, stats, shutdown.
//
// handleLine() never throws. Malformed JSON, missing fields, invalid
// departments, out-of-range priorities, duplicates, empty queues and unknown
// commands all return structured errors and keep the process alive.

#include <nlohmann/json.hpp>

#include <chrono>
#include <cstddef>
#include <optional>
#include <string>

#include "mediqueue/queue/DepartmentQueueManager.h"

namespace mediqueue {

class ProtocolHandler {
public:
  static constexpr const char* kEngineName = "mediqueue-engine";
  static constexpr const char* kEngineVersion = "1.0.0";
  static constexpr int kProtocolVersion = 2;
  static constexpr std::size_t kDefaultMaxTraceSteps = 256;

  explicit ProtocolHandler(std::size_t maxTraceSteps = kDefaultMaxTraceSteps);

  // Handle one raw input line. Blank lines return std::nullopt (no response).
  // Sets shouldExit when a valid "shutdown" command was processed.
  std::optional<std::string> handleLine(const std::string& line, bool& shouldExit);

  // Handle an already parsed request value (used by tests).
  nlohmann::json handleRequest(const nlohmann::json& request, bool& shouldExit);

  DepartmentQueueManager& manager() noexcept { return manager_; }
  const DepartmentQueueManager& manager() const noexcept { return manager_; }

private:
  nlohmann::json dispatch(const nlohmann::json& id, const std::string& command,
                          const nlohmann::json& payload, bool& shouldExit);

  nlohmann::json handleHealth();
  nlohmann::json handleInsert(const nlohmann::json& payload);
  nlohmann::json handlePeek(const nlohmann::json& payload);
  nlohmann::json handleExtract(const nlohmann::json& payload);
  nlohmann::json handleUpdatePriority(const nlohmann::json& payload);
  nlohmann::json handleRemove(const nlohmann::json& payload);
  nlohmann::json handleContains(const nlohmann::json& payload);
  nlohmann::json handleListOrdered(const nlohmann::json& payload);
  nlohmann::json handleHeapSnapshot(const nlohmann::json& payload);
  nlohmann::json handleRebuild(const nlohmann::json& payload);
  nlohmann::json handleReset(const nlohmann::json& payload);
  nlohmann::json handleStats();

  nlohmann::json success(const nlohmann::json& id, nlohmann::json result) const;
  nlohmann::json failure(const nlohmann::json& id, const std::string& code,
                         const std::string& message) const;
  nlohmann::json traceToJson(const OperationTrace& trace) const;
  nlohmann::json departmentSummaries() const;
  nlohmann::json snapshotJson(const MaxHeap& heap, int departmentId) const;

  DepartmentQueueManager manager_;
  std::chrono::steady_clock::time_point startedAt_;
  std::size_t maxTraceSteps_;
};

}  // namespace mediqueue
