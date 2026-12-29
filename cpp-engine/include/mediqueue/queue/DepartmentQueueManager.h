#pragma once
// DepartmentQueueManager - owns one independent MaxHeap per department.
//
// Departments are isolated: an entry inserted for department 1 can never be
// peeked, extracted, updated or removed through department 2. Any positive
// integer department ID is accepted, so the six seeded departments (General
// Medicine, Cardiology, Orthopedics, Pediatrics, Neurology, Emergency) work
// exactly like departments added later.
//
// The manager is the in-memory scheduling index. MySQL stays authoritative:
// `rebuild(departmentId, entries)` loads persisted WAITING rows (O(n)) and
// `reset(...)` clears heaps before a rebuild.

#include <cstddef>
#include <map>
#include <string>
#include <vector>

#include "mediqueue/heap/MaxHeap.h"

namespace mediqueue {

struct InsertResult {
  PatientQueueEntry entry;
  std::size_t position = 0;   // final heap index after heapifyUp
  std::size_t heapSize = 0;
  bool movedUp = false;       // true when the new entry moved above its insertion slot
};

struct UpdatePriorityResult {
  PatientQueueEntry entry;    // entry with the new priority
  int previousPriority = 0;
  std::size_t previousPosition = 0;
  std::size_t position = 0;
  bool movedUp = false;       // true when the new priority is higher than the previous one
  std::size_t heapSize = 0;
};

struct DepartmentStats {
  int departmentId = 0;
  std::size_t size = 0;
  bool hasTop = false;
  PatientQueueEntry top;
  bool valid = true;
};

class DepartmentQueueManager {
public:
  static constexpr int kMinDepartmentId = 1;

  static bool isValidDepartmentId(int departmentId) noexcept {
    return departmentId >= kMinDepartmentId;
  }
  // Throws EngineError(INVALID_DEPARTMENT) for IDs below 1.
  static void requireValidDepartmentId(int departmentId);

  // ---- queue operations (every call validates the department first) ----

  // Throws DUPLICATE_ENTRY, VALIDATION_ERROR, INVALID_PRIORITY, INVALID_DEPARTMENT,
  // DEPARTMENT_MISMATCH (entry.departmentId differs from `departmentId`).
  InsertResult insert(int departmentId, const PatientQueueEntry& entry,
                      OperationTrace* trace = nullptr);

  // Throws QUEUE_EMPTY when the department has no waiting entries.
  PatientQueueEntry extractMax(int departmentId, OperationTrace* trace = nullptr);

  // Throws QUEUE_EMPTY when the department has no waiting entries.
  const PatientQueueEntry& peek(int departmentId) const;

  // Throws ENTRY_NOT_FOUND, INVALID_PRIORITY, INVALID_DEPARTMENT.
  UpdatePriorityResult updatePriority(int departmentId, const std::string& queueEntryId,
                                      int newPriority, OperationTrace* trace = nullptr);

  // Throws ENTRY_NOT_FOUND, INVALID_DEPARTMENT.
  PatientQueueEntry removeById(int departmentId, const std::string& queueEntryId,
                               OperationTrace* trace = nullptr);

  // Unknown department or absent ID -> false. Valid department -> expected O(1).
  bool contains(int departmentId, const std::string& queueEntryId) const;

  // Heap position of an ID, or MaxHeap::npos when absent / unknown department.
  std::size_t indexOf(int departmentId, const std::string& queueEntryId) const noexcept;

  // Number of waiting entries in one department (0 for unknown departments).
  std::size_t sizeOf(int departmentId) const noexcept;

  // ---- persisted-state loading ----

  // Replace (or create) the department heap from persisted entries in O(n).
  // Every entry must belong to `departmentId` (else DEPARTMENT_MISMATCH).
  void rebuild(int departmentId, std::vector<PatientQueueEntry> entries,
               OperationTrace* trace = nullptr);

  // Clear one department heap (it stays registered with size 0). Returns the
  // number of removed entries. Unknown departments return 0.
  std::size_t reset(int departmentId);

  // Clear every department heap. Returns the total number of removed entries.
  std::size_t resetAll();

  // ---- read-only inspection ----

  std::size_t totalEntries() const noexcept;
  std::vector<int> departmentIds() const;
  std::vector<DepartmentStats> stats() const;
  bool validateAll(std::string* reason = nullptr) const;

  // nullptr when the department has no heap yet.
  const MaxHeap* findHeap(int departmentId) const noexcept;
  // Register an empty heap if needed and return it (used by insert / rebuild).
  MaxHeap& heapFor(int departmentId);

private:
  std::map<int, MaxHeap> queues_;  // ordered map -> deterministic stats output
};

}  // namespace mediqueue
