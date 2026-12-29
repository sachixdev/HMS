#include "mediqueue/protocol/ProtocolHandler.h"

#include <cctype>
#include <limits>
#include <string>
#include <utility>
#include <vector>

namespace mediqueue {
namespace {

// Largest integer that a JavaScript client (Node.js) can send without losing precision.
constexpr long long kMaxSafeInteger = 9007199254740991LL;
constexpr std::size_t kMaxEntriesPerRebuild = 100000;

std::string trim(const std::string& text) {
  std::size_t begin = 0;
  while (begin < text.size() && std::isspace(static_cast<unsigned char>(text[begin])) != 0) ++begin;
  std::size_t end = text.size();
  while (end > begin && std::isspace(static_cast<unsigned char>(text[end - 1])) != 0) --end;
  return text.substr(begin, end - begin);
}

int requireDepartmentId(const nlohmann::json& payload) {
  if (!payload.is_object() || !payload.contains("departmentId")) {
    throw EngineError(error_codes::kValidationError, "payload.departmentId is required.");
  }
  const nlohmann::json& value = payload.at("departmentId");
  if (!value.is_number_integer()) {
    throw EngineError(error_codes::kValidationError, "payload.departmentId must be an integer.");
  }
  const long long raw = value.get<long long>();
  if (raw < DepartmentQueueManager::kMinDepartmentId || raw > std::numeric_limits<int>::max()) {
    throw EngineError(error_codes::kInvalidDepartment,
                      "departmentId must be an integer >= " + std::to_string(DepartmentQueueManager::kMinDepartmentId) + ".");
  }
  return static_cast<int>(raw);
}

std::string requireString(const nlohmann::json& source, const char* key, std::size_t maxLength) {
  if (!source.is_object() || !source.contains(key)) {
    throw EngineError(error_codes::kValidationError, std::string("Missing required field: ") + key + ".");
  }
  const nlohmann::json& value = source.at(key);
  if (!value.is_string()) {
    throw EngineError(error_codes::kValidationError, std::string("Field '") + key + "' must be a string.");
  }
  std::string text = value.get<std::string>();
  if (text.empty()) {
    throw EngineError(error_codes::kValidationError, std::string("Field '") + key + "' must not be empty.");
  }
  if (text.size() > maxLength) {
    throw EngineError(error_codes::kValidationError,
                      std::string("Field '") + key + "' must be at most " + std::to_string(maxLength) + " characters.");
  }
  return text;
}

long long requireInteger(const nlohmann::json& source, const char* key,
                         long long minValue, long long maxValue) {
  if (!source.is_object() || !source.contains(key)) {
    throw EngineError(error_codes::kValidationError, std::string("Missing required field: ") + key + ".");
  }
  const nlohmann::json& value = source.at(key);
  if (!value.is_number_integer()) {
    throw EngineError(error_codes::kValidationError, std::string("Field '") + key + "' must be an integer.");
  }
  const long long number = value.get<long long>();
  if (number < minValue || number > maxValue) {
    throw EngineError(error_codes::kValidationError,
                      std::string("Field '") + key + "' must be between " + std::to_string(minValue) +
                          " and " + std::to_string(maxValue) + ".");
  }
  return number;
}

int requirePriority(const nlohmann::json& source, const char* key) {
  if (!source.is_object() || !source.contains(key)) {
    throw EngineError(error_codes::kValidationError, std::string("Missing required field: ") + key + ".");
  }
  const nlohmann::json& value = source.at(key);
  if (!value.is_number_integer()) {
    throw EngineError(error_codes::kValidationError, std::string("Field '") + key + "' must be an integer.");
  }
  const long long level = value.get<long long>();
  if (level < PatientQueueEntry::kMinPriority || level > PatientQueueEntry::kMaxPriority) {
    throw EngineError(error_codes::kInvalidPriority, "priorityLevel must be an integer between 1 and 5.");
  }
  return static_cast<int>(level);
}

// Parse one queue entry from `source`. When source has no departmentId, the
// target `departmentId` is used; when it has one, it must match the target.
PatientQueueEntry parseEntry(const nlohmann::json& source, int departmentId) {
  if (!source.is_object()) {
    throw EngineError(error_codes::kValidationError, "A queue entry must be a JSON object.");
  }
  const std::string queueEntryId = requireString(source, "queueEntryId", PatientQueueEntry::kMaxIdLength);
  const long long patientId = requireInteger(source, "patientId", 1, kMaxSafeInteger);
  const long long visitId = requireInteger(source, "visitId", 1, kMaxSafeInteger);
  const long long tokenNumber = requireInteger(source, "tokenNumber", 1, kMaxSafeInteger);
  const int priorityLevel = requirePriority(source, "priorityLevel");
  const long long arrivalSequence = requireInteger(source, "arrivalSequence", 1, kMaxSafeInteger);

  if (source.contains("departmentId")) {
    const nlohmann::json& value = source.at("departmentId");
    if (!value.is_number_integer()) {
      throw EngineError(error_codes::kValidationError, "Field 'departmentId' must be an integer.");
    }
    const long long entryDepartmentId = value.get<long long>();
    if (entryDepartmentId != departmentId) {
      throw EngineError(error_codes::kDepartmentMismatch,
                        "Entry departmentId (" + std::to_string(entryDepartmentId) +
                            ") does not match payload.departmentId (" + std::to_string(departmentId) + ").");
    }
  }

  PatientQueueEntry entry(queueEntryId, patientId, visitId, tokenNumber, departmentId,
                          priorityLevel, arrivalSequence);
  entry.validate();
  return entry;
}

PatientQueueEntry parseEntryFromPayload(const nlohmann::json& payload, int departmentId) {
  if (payload.contains("entry")) return parseEntry(payload.at("entry"), departmentId);
  return parseEntry(payload, departmentId);
}

}  // namespace

ProtocolHandler::ProtocolHandler(std::size_t maxTraceSteps)
    : startedAt_(std::chrono::steady_clock::now()), maxTraceSteps_(maxTraceSteps) {}

// ---------------------------------------------------------------------------
// Framing: one request line in, one single-line response out
// ---------------------------------------------------------------------------
std::optional<std::string> ProtocolHandler::handleLine(const std::string& line, bool& shouldExit) {
  const std::string trimmed = trim(line);
  if (trimmed.empty()) return std::nullopt;

  nlohmann::json request = nlohmann::json::parse(trimmed, nullptr, /*allow_exceptions=*/false);
  if (request.is_discarded()) {
    return failure(nullptr, error_codes::kInvalidJson,
                   "Malformed JSON. Send exactly one JSON object per line.")
        .dump();
  }
  return handleRequest(request, shouldExit).dump();
}

nlohmann::json ProtocolHandler::handleRequest(const nlohmann::json& request, bool& shouldExit) {
  if (!request.is_object()) {
    return failure(nullptr, error_codes::kInvalidRequest, "Request must be a JSON object.");
  }
  if (!request.contains("id") || request.at("id").is_null() ||
      !(request.at("id").is_string() || request.at("id").is_number_integer())) {
    return failure(nullptr, error_codes::kInvalidRequest,
                   "Request must contain 'id' as a non-empty string or an integer.");
  }
  const nlohmann::json id = request.at("id");
  if (id.is_string() && id.get<std::string>().empty()) {
    return failure(nullptr, error_codes::kInvalidRequest, "Request 'id' must not be empty.");
  }
  if (!request.contains("command") || !request.at("command").is_string() ||
      request.at("command").get<std::string>().empty()) {
    return failure(id, error_codes::kInvalidRequest,
                   "Request must contain a non-empty string field 'command'.");
  }
  nlohmann::json payload = nlohmann::json::object();
  if (request.contains("payload") && !request.at("payload").is_null()) {
    if (!request.at("payload").is_object()) {
      return failure(id, error_codes::kInvalidRequest, "Request field 'payload' must be a JSON object.");
    }
    payload = request.at("payload");
  }

  const std::string command = request.at("command").get<std::string>();
  try {
    return dispatch(id, command, payload, shouldExit);
  } catch (const EngineError& err) {
    return failure(id, err.code(), err.what());
  } catch (const nlohmann::json::exception& err) {
    return failure(id, error_codes::kInvalidRequest, std::string("JSON type error: ") + err.what());
  } catch (const std::exception& err) {
    return failure(id, error_codes::kInternalError, std::string("Engine failure: ") + err.what());
  }
}

nlohmann::json ProtocolHandler::dispatch(const nlohmann::json& id, const std::string& command,
                                         const nlohmann::json& payload, bool& shouldExit) {
  if (command == "health") return success(id, handleHealth());
  if (command == "insert") return success(id, handleInsert(payload));
  if (command == "peek") return success(id, handlePeek(payload));
  if (command == "extract") return success(id, handleExtract(payload));
  if (command == "update_priority") return success(id, handleUpdatePriority(payload));
  if (command == "remove") return success(id, handleRemove(payload));
  if (command == "contains") return success(id, handleContains(payload));
  if (command == "list_ordered") return success(id, handleListOrdered(payload));
  if (command == "heap_snapshot") return success(id, handleHeapSnapshot(payload));
  if (command == "rebuild") return success(id, handleRebuild(payload));
  if (command == "reset") return success(id, handleReset(payload));
  if (command == "stats") return success(id, handleStats());
  if (command == "shutdown") {
    shouldExit = true;
    return success(id, nlohmann::json{{"shuttingDown", true}});
  }
  throw EngineError(error_codes::kUnknownCommand, "Unknown command: " + command);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
nlohmann::json ProtocolHandler::handleHealth() {
  const auto now = std::chrono::steady_clock::now();
  const auto uptimeMs = std::chrono::duration_cast<std::chrono::milliseconds>(now - startedAt_).count();

  nlohmann::json departments = nlohmann::json::array();
  for (const DepartmentStats& s : manager_.stats()) {
    departments.push_back({{"departmentId", s.departmentId}, {"size", s.size}});
  }
  const nlohmann::json commands = nlohmann::json::array({
      "health", "insert", "peek", "extract", "update_priority", "remove", "contains",
      "list_ordered", "heap_snapshot", "rebuild", "reset", "stats", "shutdown"});

  return nlohmann::json{
      {"status", "ok"},
      {"engine", kEngineName},
      {"version", kEngineVersion},
      {"protocolVersion", kProtocolVersion},
      {"cppStandard", "C++17"},
      {"uptimeMs", static_cast<long long>(uptimeMs)},
      {"departments", std::move(departments)},
      {"totalEntries", manager_.totalEntries()},
      {"heapValid", manager_.validateAll(nullptr)},
      {"commands", commands},
  };
}

nlohmann::json ProtocolHandler::handleInsert(const nlohmann::json& payload) {
  const int departmentId = requireDepartmentId(payload);
  const PatientQueueEntry entry = parseEntryFromPayload(payload, departmentId);
  OperationTrace trace(maxTraceSteps_);
  const InsertResult res = manager_.insert(departmentId, entry, &trace);
  return nlohmann::json{
      {"departmentId", departmentId},
      {"entry", res.entry.toJson()},
      {"position", res.position},
      {"heapSize", res.heapSize},
      {"movedUp", res.movedUp},
      {"trace", traceToJson(trace)},
  };
}

nlohmann::json ProtocolHandler::handlePeek(const nlohmann::json& payload) {
  const int departmentId = requireDepartmentId(payload);
  const PatientQueueEntry& top = manager_.peek(departmentId);  // throws QUEUE_EMPTY
  return nlohmann::json{
      {"departmentId", departmentId},
      {"entry", top.toJson()},
      {"heapSize", manager_.sizeOf(departmentId)},
  };
}

nlohmann::json ProtocolHandler::handleExtract(const nlohmann::json& payload) {
  const int departmentId = requireDepartmentId(payload);
  OperationTrace trace(maxTraceSteps_);
  const PatientQueueEntry entry = manager_.extractMax(departmentId, &trace);
  return nlohmann::json{
      {"departmentId", departmentId},
      {"entry", entry.toJson()},
      {"heapSize", manager_.sizeOf(departmentId)},
      {"trace", traceToJson(trace)},
  };
}

nlohmann::json ProtocolHandler::handleUpdatePriority(const nlohmann::json& payload) {
  const int departmentId = requireDepartmentId(payload);
  const std::string queueEntryId = requireString(payload, "queueEntryId", PatientQueueEntry::kMaxIdLength);
  const int priorityLevel = requirePriority(payload, "priorityLevel");
  OperationTrace trace(maxTraceSteps_);
  const UpdatePriorityResult res =
      manager_.updatePriority(departmentId, queueEntryId, priorityLevel, &trace);
  return nlohmann::json{
      {"departmentId", departmentId},
      {"entry", res.entry.toJson()},
      {"previousPriority", res.previousPriority},
      {"movedUp", res.movedUp},
      {"previousPosition", res.previousPosition},
      {"position", res.position},
      {"heapSize", res.heapSize},
      {"trace", traceToJson(trace)},
  };
}

nlohmann::json ProtocolHandler::handleRemove(const nlohmann::json& payload) {
  const int departmentId = requireDepartmentId(payload);
  const std::string queueEntryId = requireString(payload, "queueEntryId", PatientQueueEntry::kMaxIdLength);
  OperationTrace trace(maxTraceSteps_);
  const PatientQueueEntry removed = manager_.removeById(departmentId, queueEntryId, &trace);
  return nlohmann::json{
      {"departmentId", departmentId},
      {"removed", removed.toJson()},
      {"heapSize", manager_.sizeOf(departmentId)},
      {"trace", traceToJson(trace)},
  };
}

nlohmann::json ProtocolHandler::handleContains(const nlohmann::json& payload) {
  const int departmentId = requireDepartmentId(payload);
  const std::string queueEntryId = requireString(payload, "queueEntryId", PatientQueueEntry::kMaxIdLength);
  const bool found = manager_.contains(departmentId, queueEntryId);
  nlohmann::json result = nlohmann::json{
      {"departmentId", departmentId},
      {"queueEntryId", queueEntryId},
      {"contains", found},
      {"position", nullptr},
  };
  if (found) result["position"] = manager_.indexOf(departmentId, queueEntryId);
  return result;
}

nlohmann::json ProtocolHandler::handleListOrdered(const nlohmann::json& payload) {
  const int departmentId = requireDepartmentId(payload);
  std::vector<PatientQueueEntry> ordered;
  if (const MaxHeap* heap = manager_.findHeap(departmentId)) {
    ordered = heap->getOrderedQueue();  // non-destructive: works on a copy
  }
  nlohmann::json list = nlohmann::json::array();
  for (const PatientQueueEntry& entry : ordered) list.push_back(entry.toJson());
  return nlohmann::json{
      {"departmentId", departmentId},
      {"size", ordered.size()},
      {"ordered", std::move(list)},
  };
}

nlohmann::json ProtocolHandler::handleHeapSnapshot(const nlohmann::json& payload) {
  const int departmentId = requireDepartmentId(payload);
  static const MaxHeap kEmptyHeap;
  const MaxHeap* heap = manager_.findHeap(departmentId);
  return snapshotJson(heap == nullptr ? kEmptyHeap : *heap, departmentId);
}

nlohmann::json ProtocolHandler::handleRebuild(const nlohmann::json& payload) {
  const int departmentId = requireDepartmentId(payload);
  if (!payload.contains("entries") || !payload.at("entries").is_array()) {
    throw EngineError(error_codes::kValidationError, "payload.entries must be an array.");
  }
  const nlohmann::json& rawEntries = payload.at("entries");
  if (rawEntries.size() > kMaxEntriesPerRebuild) {
    throw EngineError(error_codes::kValidationError,
                      "payload.entries must contain at most " + std::to_string(kMaxEntriesPerRebuild) + " entries.");
  }
  std::vector<PatientQueueEntry> entries;
  entries.reserve(rawEntries.size());
  for (const nlohmann::json& item : rawEntries) {
    entries.push_back(parseEntry(item, departmentId));
  }
  OperationTrace trace(maxTraceSteps_);
  manager_.rebuild(departmentId, std::move(entries), &trace);  // O(n) Floyd heap construction
  return nlohmann::json{
      {"departmentId", departmentId},
      {"heapSize", manager_.sizeOf(departmentId)},
      {"trace", traceToJson(trace)},
  };
}

nlohmann::json ProtocolHandler::handleReset(const nlohmann::json& payload) {
  if (payload.contains("all")) {
    if (!payload.at("all").is_boolean()) {
      throw EngineError(error_codes::kValidationError, "payload.all must be a boolean.");
    }
    if (payload.at("all").get<bool>()) {
      const std::size_t cleared = manager_.resetAll();
      return nlohmann::json{
          {"all", true},
          {"cleared", cleared},
          {"departments", departmentSummaries()},
      };
    }
  }
  const int departmentId = requireDepartmentId(payload);
  const std::size_t cleared = manager_.reset(departmentId);
  return nlohmann::json{
      {"departmentId", departmentId},
      {"cleared", cleared},
      {"departments", departmentSummaries()},
  };
}

nlohmann::json ProtocolHandler::handleStats() {
  nlohmann::json departments = nlohmann::json::array();
  std::size_t total = 0;
  for (const DepartmentStats& s : manager_.stats()) {
    total += s.size;
    nlohmann::json item = nlohmann::json{
        {"departmentId", s.departmentId},
        {"size", s.size},
        {"valid", s.valid},
        {"top", nullptr},
    };
    if (s.hasTop) item["top"] = s.top.toJson();
    departments.push_back(std::move(item));
  }
  return nlohmann::json{
      {"totalEntries", total},
      {"departmentCount", departments.size()},
      {"heapValid", manager_.validateAll(nullptr)},
      {"departments", std::move(departments)},
  };
}

// ---------------------------------------------------------------------------
// Response builders and helpers
// ---------------------------------------------------------------------------
nlohmann::json ProtocolHandler::success(const nlohmann::json& id, nlohmann::json result) const {
  nlohmann::json response = nlohmann::json::object();
  response["id"] = id;
  response["success"] = true;
  response["result"] = std::move(result);
  return response;
}

nlohmann::json ProtocolHandler::failure(const nlohmann::json& id, const std::string& code,
                                        const std::string& message) const {
  nlohmann::json response = nlohmann::json::object();
  response["id"] = id;
  response["success"] = false;
  response["error"] = nlohmann::json{{"code", code}, {"message", message}};
  return response;
}

nlohmann::json ProtocolHandler::traceToJson(const OperationTrace& trace) const {
  nlohmann::json steps = nlohmann::json::array();
  for (const TraceStep& step : trace.steps()) steps.push_back(step.toJson());
  return nlohmann::json{{"steps", std::move(steps)}, {"truncated", trace.truncated()}};
}

nlohmann::json ProtocolHandler::departmentSummaries() const {
  nlohmann::json departments = nlohmann::json::array();
  for (const DepartmentStats& s : manager_.stats()) {
    departments.push_back({{"departmentId", s.departmentId}, {"size", s.size}});
  }
  return departments;
}

nlohmann::json ProtocolHandler::snapshotJson(const MaxHeap& heap, int departmentId) const {
  const std::vector<PatientQueueEntry>& array = heap.getHeapArray();
  const std::size_t n = array.size();

  nlohmann::json ids = nlohmann::json::array();
  nlohmann::json nodes = nlohmann::json::array();
  nlohmann::json indexMap = nlohmann::json::object();

  for (std::size_t i = 0; i < n; ++i) {
    const PatientQueueEntry& e = array[i];
    const std::size_t left = MaxHeap::leftChildIndex(i);
    const std::size_t right = MaxHeap::rightChildIndex(i);
    const bool hasParent = i > 0;
    const bool hasLeft = left < n;
    const bool hasRight = right < n;

    nlohmann::json node = nlohmann::json::object();
    node["index"] = i;
    node["queueEntryId"] = e.queueEntryId();
    node["patientId"] = e.patientId();
    node["visitId"] = e.visitId();
    node["tokenNumber"] = e.tokenNumber();
    node["priorityLevel"] = e.priorityLevel();
    node["priorityName"] = PatientQueueEntry::priorityName(e.priorityLevel());
    node["arrivalSequence"] = e.arrivalSequence();
    node["parentIndex"] = hasParent ? nlohmann::json(MaxHeap::parentIndex(i)) : nlohmann::json(nullptr);
    node["leftChildIndex"] = hasLeft ? nlohmann::json(left) : nlohmann::json(nullptr);
    node["rightChildIndex"] = hasRight ? nlohmann::json(right) : nlohmann::json(nullptr);
    node["parentId"] = hasParent ? nlohmann::json(array[MaxHeap::parentIndex(i)].queueEntryId()) : nlohmann::json(nullptr);
    node["leftChildId"] = hasLeft ? nlohmann::json(array[left].queueEntryId()) : nlohmann::json(nullptr);
    node["rightChildId"] = hasRight ? nlohmann::json(array[right].queueEntryId()) : nlohmann::json(nullptr);
    nodes.push_back(std::move(node));

    ids.push_back(e.queueEntryId());
    indexMap[e.queueEntryId()] = i;
  }

  std::string reason;
  const bool valid = heap.validate(&reason);
  nlohmann::json result = nlohmann::json::object();
  result["departmentId"] = departmentId;
  result["size"] = n;
  result["valid"] = valid;
  if (!valid) result["validationError"] = reason;
  result["array"] = std::move(ids);
  result["nodes"] = std::move(nodes);
  result["indexMap"] = std::move(indexMap);
  return result;
}

}  // namespace mediqueue
