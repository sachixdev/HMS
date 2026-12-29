#pragma once
// PatientQueueEntry - the only patient-related data the C++ scheduling engine
// stores. It deliberately contains identifiers and scheduling metadata only:
// no name, phone, address, diagnosis or any other sensitive patient detail.
//
// Heartbeat of the scheduler:
//   - priorityLevel   : fictional clinician-assigned level 1..5 (5 served first)
//   - arrivalSequence : persistent check-in order, used as FIFO tie-breaker
//   - queueEntryId    : unique ID and final deterministic tie-breaker

#include <nlohmann/json.hpp>

#include <cstdint>
#include <string>

namespace mediqueue {

class PatientQueueEntry {
public:
  static constexpr int kMinPriority = 1;  // Routine
  static constexpr int kMaxPriority = 5;  // Critical
  static constexpr std::size_t kMaxIdLength = 64;

  // Fields are stored as given. Call validate() (MaxHeap does it) to reject
  // out-of-range values; the constructor never throws.
  PatientQueueEntry() = default;
  PatientQueueEntry(std::string queueEntryId,
                    long long patientId,
                    long long visitId,
                    long long tokenNumber,
                    int departmentId,
                    int priorityLevel,
                    long long arrivalSequence);

  // --- read accessors ---
  const std::string& queueEntryId() const noexcept { return queueEntryId_; }
  long long patientId() const noexcept { return patientId_; }
  long long visitId() const noexcept { return visitId_; }
  long long tokenNumber() const noexcept { return tokenNumber_; }
  int departmentId() const noexcept { return departmentId_; }
  int priorityLevel() const noexcept { return priorityLevel_; }
  long long arrivalSequence() const noexcept { return arrivalSequence_; }

  // --- controlled mutation: priority is the only mutable scheduling field ---
  // Throws EngineError(INVALID_PRIORITY) when the level is not 1..5.
  void setPriorityLevel(int level);

  // --- priority rules (academic demonstration, never inferred automatically) ---
  static bool isValidPriority(int level) noexcept {
    return level >= kMinPriority && level <= kMaxPriority;
  }
  static const char* priorityName(int level) noexcept;

  // True when `a` must be served before `b`:
  //   1) higher priorityLevel wins,
  //   2) equal priority: smaller arrivalSequence wins (FIFO),
  //   3) still equal: lexicographically smaller queueEntryId wins (deterministic).
  // The rule is a strict total order on distinct IDs, so the heap is stable
  // and every operation is deterministic.
  static bool hasHigherPriority(const PatientQueueEntry& a, const PatientQueueEntry& b) noexcept;

  // Full field validation. Throws EngineError("VALIDATION_ERROR").
  void validate() const;

  // JSON form used by the NDJSON protocol:
  // { queueEntryId, patientId, visitId, tokenNumber, departmentId,
  //   priorityLevel, priorityName, arrivalSequence }
  nlohmann::json toJson() const;

private:
  std::string queueEntryId_;
  long long patientId_ = 0;
  long long visitId_ = 0;
  long long tokenNumber_ = 0;
  int departmentId_ = 0;
  int priorityLevel_ = kMinPriority;
  long long arrivalSequence_ = 0;
};

}  // namespace mediqueue
