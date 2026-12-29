#include "mediqueue/models/PatientQueueEntry.h"

#include "mediqueue/core/EngineError.h"

#include <utility>

namespace mediqueue {

PatientQueueEntry::PatientQueueEntry(std::string queueEntryId,
                                     long long patientId,
                                     long long visitId,
                                     long long tokenNumber,
                                     int departmentId,
                                     int priorityLevel,
                                     long long arrivalSequence)
    : queueEntryId_(std::move(queueEntryId)),
      patientId_(patientId),
      visitId_(visitId),
      tokenNumber_(tokenNumber),
      departmentId_(departmentId),
      priorityLevel_(priorityLevel),
      arrivalSequence_(arrivalSequence) {}

void PatientQueueEntry::setPriorityLevel(int level) {
  if (!isValidPriority(level)) {
    throw EngineError(error_codes::kInvalidPriority,
                      "priorityLevel must be an integer between " +
                          std::to_string(kMinPriority) + " and " +
                          std::to_string(kMaxPriority) + ".");
  }
  priorityLevel_ = level;
}

const char* PatientQueueEntry::priorityName(int level) noexcept {
  switch (level) {
    case 5: return "Critical";
    case 4: return "High";
    case 3: return "Moderate";
    case 2: return "Low";
    case 1: return "Routine";
    default: return "Unknown";
  }
}

bool PatientQueueEntry::hasHigherPriority(const PatientQueueEntry& a,
                                          const PatientQueueEntry& b) noexcept {
  if (a.priorityLevel_ != b.priorityLevel_) {
    return a.priorityLevel_ > b.priorityLevel_;          // higher level first
  }
  if (a.arrivalSequence_ != b.arrivalSequence_) {
    return a.arrivalSequence_ < b.arrivalSequence_;      // FIFO on equal priority
  }
  return a.queueEntryId_ < b.queueEntryId_;              // final deterministic tie-break
}

void PatientQueueEntry::validate() const {
  if (queueEntryId_.empty()) {
    throw EngineError(error_codes::kValidationError, "queueEntryId must not be empty.");
  }
  if (queueEntryId_.size() > kMaxIdLength) {
    throw EngineError(error_codes::kValidationError,
                      "queueEntryId must be at most " + std::to_string(kMaxIdLength) + " characters.");
  }
  if (patientId_ < 1) {
    throw EngineError(error_codes::kValidationError, "patientId must be a positive integer.");
  }
  if (visitId_ < 1) {
    throw EngineError(error_codes::kValidationError, "visitId must be a positive integer.");
  }
  if (tokenNumber_ < 1) {
    throw EngineError(error_codes::kValidationError, "tokenNumber must be a positive integer.");
  }
  if (departmentId_ < 1) {
    throw EngineError(error_codes::kInvalidDepartment, "departmentId must be a positive integer.");
  }
  if (arrivalSequence_ < 1) {
    throw EngineError(error_codes::kValidationError, "arrivalSequence must be a positive integer.");
  }
  if (!isValidPriority(priorityLevel_)) {
    throw EngineError(error_codes::kInvalidPriority,
                      "priorityLevel must be an integer between " +
                          std::to_string(kMinPriority) + " and " +
                          std::to_string(kMaxPriority) + ".");
  }
}

nlohmann::json PatientQueueEntry::toJson() const {
  nlohmann::json j = nlohmann::json::object();
  j["queueEntryId"] = queueEntryId_;
  j["patientId"] = patientId_;
  j["visitId"] = visitId_;
  j["tokenNumber"] = tokenNumber_;
  j["departmentId"] = departmentId_;
  j["priorityLevel"] = priorityLevel_;
  j["priorityName"] = priorityName(priorityLevel_);
  j["arrivalSequence"] = arrivalSequence_;
  return j;
}

}  // namespace mediqueue
