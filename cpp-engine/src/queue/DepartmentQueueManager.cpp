#include "mediqueue/queue/DepartmentQueueManager.h"

#include <utility>

namespace mediqueue {

void DepartmentQueueManager::requireValidDepartmentId(int departmentId) {
  if (!isValidDepartmentId(departmentId)) {
    throw EngineError(error_codes::kInvalidDepartment,
                      "departmentId must be an integer >= " + std::to_string(kMinDepartmentId) + ".");
  }
}

MaxHeap& DepartmentQueueManager::heapFor(int departmentId) {
  requireValidDepartmentId(departmentId);
  return queues_[departmentId];  // creates an empty heap for new departments
}

const MaxHeap* DepartmentQueueManager::findHeap(int departmentId) const noexcept {
  if (!isValidDepartmentId(departmentId)) return nullptr;
  const auto it = queues_.find(departmentId);
  return it == queues_.end() ? nullptr : &it->second;
}

InsertResult DepartmentQueueManager::insert(int departmentId, const PatientQueueEntry& entry,
                                            OperationTrace* trace) {
  requireValidDepartmentId(departmentId);
  entry.validate();
  if (entry.departmentId() != departmentId) {
    throw EngineError(error_codes::kDepartmentMismatch,
                      "Entry departmentId (" + std::to_string(entry.departmentId()) +
                          ") does not match the target department (" + std::to_string(departmentId) + ").");
  }
  MaxHeap& heap = heapFor(departmentId);
  const std::size_t slot = heap.size();

  InsertResult result;
  heap.insert(entry, trace);
  result.entry = entry;
  result.position = heap.indexOf(entry.queueEntryId());
  result.heapSize = heap.size();
  result.movedUp = result.position < slot;
  return result;
}

PatientQueueEntry DepartmentQueueManager::extractMax(int departmentId, OperationTrace* trace) {
  requireValidDepartmentId(departmentId);
  const MaxHeap* heap = findHeap(departmentId);
  if (heap == nullptr || heap->isEmpty()) {
    throw EngineError(error_codes::kQueueEmpty,
                      "Department " + std::to_string(departmentId) + " has no waiting entries.");
  }
  return queues_.at(departmentId).extractMax(trace);
}

const PatientQueueEntry& DepartmentQueueManager::peek(int departmentId) const {
  requireValidDepartmentId(departmentId);
  const MaxHeap* heap = findHeap(departmentId);
  if (heap == nullptr || heap->isEmpty()) {
    throw EngineError(error_codes::kQueueEmpty,
                      "Department " + std::to_string(departmentId) + " has no waiting entries.");
  }
  return heap->peek();
}

UpdatePriorityResult DepartmentQueueManager::updatePriority(int departmentId,
                                                            const std::string& queueEntryId,
                                                            int newPriority,
                                                            OperationTrace* trace) {
  requireValidDepartmentId(departmentId);
  const MaxHeap* heap = findHeap(departmentId);
  const std::size_t previousPosition = heap == nullptr ? MaxHeap::npos : heap->indexOf(queueEntryId);
  if (heap == nullptr || previousPosition == MaxHeap::npos) {
    throw EngineError(error_codes::kEntryNotFound,
                      "No queue entry \"" + queueEntryId + "\" in department " +
                          std::to_string(departmentId) + ".");
  }
  const int previousPriority = heap->getHeapArray()[previousPosition].priorityLevel();

  UpdatePriorityResult result;
  result.movedUp = queues_.at(departmentId).updatePriority(queueEntryId, newPriority, trace);
  const MaxHeap& updated = queues_.at(departmentId);
  result.entry = updated.getHeapArray()[updated.indexOf(queueEntryId)];
  result.previousPriority = previousPriority;
  result.previousPosition = previousPosition;
  result.position = updated.indexOf(queueEntryId);
  result.heapSize = updated.size();
  return result;
}

PatientQueueEntry DepartmentQueueManager::removeById(int departmentId,
                                                     const std::string& queueEntryId,
                                                     OperationTrace* trace) {
  requireValidDepartmentId(departmentId);
  const MaxHeap* heap = findHeap(departmentId);
  if (heap == nullptr || !heap->contains(queueEntryId)) {
    throw EngineError(error_codes::kEntryNotFound,
                      "No queue entry \"" + queueEntryId + "\" in department " +
                          std::to_string(departmentId) + ".");
  }
  return queues_.at(departmentId).removeById(queueEntryId, trace);
}

bool DepartmentQueueManager::contains(int departmentId, const std::string& queueEntryId) const {
  const MaxHeap* heap = findHeap(departmentId);
  return heap != nullptr && heap->contains(queueEntryId);
}

std::size_t DepartmentQueueManager::indexOf(int departmentId,
                                            const std::string& queueEntryId) const noexcept {
  const MaxHeap* heap = findHeap(departmentId);
  return heap == nullptr ? MaxHeap::npos : heap->indexOf(queueEntryId);
}

std::size_t DepartmentQueueManager::sizeOf(int departmentId) const noexcept {
  const MaxHeap* heap = findHeap(departmentId);
  return heap == nullptr ? 0 : heap->size();
}

void DepartmentQueueManager::rebuild(int departmentId, std::vector<PatientQueueEntry> entries,
                                     OperationTrace* trace) {
  requireValidDepartmentId(departmentId);
  for (const PatientQueueEntry& entry : entries) {
    if (entry.departmentId() != departmentId) {
      throw EngineError(error_codes::kDepartmentMismatch,
                        "Entry \"" + entry.queueEntryId() + "\" belongs to department " +
                            std::to_string(entry.departmentId()) + ", not " + std::to_string(departmentId) + ".");
    }
  }
  // buildHeap validates every entry and rejects duplicates before mutating.
  MaxHeap& heap = heapFor(departmentId);
  heap.buildHeap(std::move(entries), trace);
}

std::size_t DepartmentQueueManager::reset(int departmentId) {
  requireValidDepartmentId(departmentId);
  const auto it = queues_.find(departmentId);
  if (it == queues_.end()) return 0;
  const std::size_t cleared = it->second.size();
  it->second.clear();
  return cleared;
}

std::size_t DepartmentQueueManager::resetAll() {
  std::size_t cleared = 0;
  for (auto& [departmentId, heap] : queues_) {
    (void)departmentId;
    cleared += heap.size();
    heap.clear();
  }
  return cleared;
}

std::size_t DepartmentQueueManager::totalEntries() const noexcept {
  std::size_t total = 0;
  for (const auto& [departmentId, heap] : queues_) {
    (void)departmentId;
    total += heap.size();
  }
  return total;
}

std::vector<int> DepartmentQueueManager::departmentIds() const {
  std::vector<int> ids;
  ids.reserve(queues_.size());
  for (const auto& [departmentId, heap] : queues_) {
    (void)heap;
    ids.push_back(departmentId);
  }
  return ids;
}

std::vector<DepartmentStats> DepartmentQueueManager::stats() const {
  std::vector<DepartmentStats> result;
  result.reserve(queues_.size());
  for (const auto& [departmentId, heap] : queues_) {
    DepartmentStats s;
    s.departmentId = departmentId;
    s.size = heap.size();
    s.valid = heap.validate(nullptr);
    if (!heap.isEmpty()) {
      s.hasTop = true;
      s.top = heap.peek();
    }
    result.push_back(std::move(s));
  }
  return result;
}

bool DepartmentQueueManager::validateAll(std::string* reason) const {
  for (const auto& [departmentId, heap] : queues_) {
    std::string localReason;
    if (!heap.validate(&localReason)) {
      if (reason != nullptr) {
        *reason = "department " + std::to_string(departmentId) + ": " + localReason;
      }
      return false;
    }
    if (heap.size() > 0 && heap.getHeapArray().size() != heap.size()) {
      if (reason != nullptr) *reason = "department " + std::to_string(departmentId) + ": size mismatch";
      return false;
    }
  }
  return true;
}

}  // namespace mediqueue
