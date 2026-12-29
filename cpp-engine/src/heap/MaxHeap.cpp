#include "mediqueue/heap/MaxHeap.h"

#include <algorithm>
#include <sstream>
#include <utility>

namespace mediqueue {
namespace {

void addStep(OperationTrace* trace, const char* action, std::string detail,
             long long indexA = -1, long long indexB = -1,
             std::string idA = {}, std::string idB = {}) {
  if (trace == nullptr) return;
  TraceStep step;
  step.action = action;
  step.detail = std::move(detail);
  step.indexA = indexA;
  step.indexB = indexB;
  step.idA = std::move(idA);
  step.idB = std::move(idB);
  trace->add(std::move(step));
}

std::string describe(const PatientQueueEntry& e) {
  return e.queueEntryId() + "(p=" + std::to_string(e.priorityLevel()) +
         ",seq=" + std::to_string(e.arrivalSequence()) + ")";
}

}  // namespace

nlohmann::json TraceStep::toJson() const {
  nlohmann::json j = nlohmann::json::object();
  j["action"] = action;
  j["detail"] = detail;
  j["indexA"] = indexA;
  j["indexB"] = indexB;
  j["idA"] = idA;
  j["idB"] = idB;
  return j;
}

void OperationTrace::add(TraceStep step) {
  if (steps_.size() >= maxSteps_) {
    truncated_ = true;
    return;
  }
  steps_.push_back(std::move(step));
}

// ---------------------------------------------------------------------------
// Insert: O(log n)
// ---------------------------------------------------------------------------
bool MaxHeap::insert(const PatientQueueEntry& entry, OperationTrace* trace) {
  entry.validate();
  if (contains(entry.queueEntryId())) {
    throw EngineError(error_codes::kDuplicateEntry,
                      "An entry with queueEntryId \"" + entry.queueEntryId() + "\" already exists.");
  }
  const std::size_t position = heap_.size();
  heap_.push_back(entry);
  index_[entry.queueEntryId()] = position;  // register before heapifyUp uses swapNodes
  addStep(trace, "insert", "Appended " + describe(entry) + " at index " + std::to_string(position),
          static_cast<long long>(position), -1, entry.queueEntryId(), {});
  heapifyUp(position, trace);
  return true;
}

// ---------------------------------------------------------------------------
// Heapify up: O(log n) - at most one swap per level
// ---------------------------------------------------------------------------
void MaxHeap::heapifyUp(std::size_t index, OperationTrace* trace) {
  if (heap_.empty() || index >= heap_.size()) return;
  addStep(trace, "heapify_up", "Restoring heap upward from index " + std::to_string(index),
          static_cast<long long>(index), -1, heap_[index].queueEntryId(), {});
  while (index > 0) {
    const std::size_t parent = parentIndex(index);
    const bool better = higherPriority(heap_[index], heap_[parent]);
    addStep(trace, "compare",
            "Compare child " + describe(heap_[index]) + " at index " + std::to_string(index) +
                " with parent " + describe(heap_[parent]) + " at index " + std::to_string(parent) +
                (better ? " -> child has higher priority" : " -> heap property holds"),
            static_cast<long long>(index), static_cast<long long>(parent),
            heap_[index].queueEntryId(), heap_[parent].queueEntryId());
    if (!better) break;
    swapNodes(index, parent, trace);
    index = parent;
  }
}

// ---------------------------------------------------------------------------
// Heapify down: O(log n) - at most one swap per level
// ---------------------------------------------------------------------------
void MaxHeap::heapifyDown(std::size_t index, OperationTrace* trace) {
  const std::size_t n = heap_.size();
  if (index >= n) return;
  addStep(trace, "heapify_down", "Restoring heap downward from index " + std::to_string(index),
          static_cast<long long>(index), -1, heap_[index].queueEntryId(), {});
  while (true) {
    const std::size_t left = leftChildIndex(index);
    const std::size_t right = rightChildIndex(index);
    std::size_t largest = index;

    if (left < n) {
      const bool leftBetter = higherPriority(heap_[left], heap_[largest]);
      addStep(trace, "compare",
              "Compare left child " + describe(heap_[left]) + " at index " + std::to_string(left) +
                  " with current best " + describe(heap_[largest]) + " at index " + std::to_string(largest) +
                  (leftBetter ? " -> left child is better" : " -> current best stays"),
              static_cast<long long>(left), static_cast<long long>(largest),
              heap_[left].queueEntryId(), heap_[largest].queueEntryId());
      if (leftBetter) largest = left;
    }
    if (right < n) {
      const bool rightBetter = higherPriority(heap_[right], heap_[largest]);
      addStep(trace, "compare",
              "Compare right child " + describe(heap_[right]) + " at index " + std::to_string(right) +
                  " with current best " + describe(heap_[largest]) + " at index " + std::to_string(largest) +
                  (rightBetter ? " -> right child is better" : " -> current best stays"),
              static_cast<long long>(right), static_cast<long long>(largest),
              heap_[right].queueEntryId(), heap_[largest].queueEntryId());
      if (rightBetter) largest = right;
    }
    if (largest == index) break;
    swapNodes(index, largest, trace);
    index = largest;
  }
}

// ---------------------------------------------------------------------------
// Swap two positions and keep the ID -> index map in sync. O(1)
// ---------------------------------------------------------------------------
void MaxHeap::swapNodes(std::size_t a, std::size_t b, OperationTrace* trace) {
  if (a == b || a >= heap_.size() || b >= heap_.size()) return;
  std::swap(heap_[a], heap_[b]);
  index_[heap_[a].queueEntryId()] = a;
  index_[heap_[b].queueEntryId()] = b;
  addStep(trace, "swap",
          "Swap index " + std::to_string(a) + " (" + describe(heap_[a]) + ") with index " +
              std::to_string(b) + " (" + describe(heap_[b]) + ") and update the index map",
          static_cast<long long>(a), static_cast<long long>(b),
          heap_[a].queueEntryId(), heap_[b].queueEntryId());
}

// ---------------------------------------------------------------------------
// Extract max: O(log n) - move the last element to the root, then heapifyDown
// ---------------------------------------------------------------------------
PatientQueueEntry MaxHeap::extractMax(OperationTrace* trace) {
  if (heap_.empty()) {
    throw EngineError(error_codes::kQueueEmpty, "Cannot extract: the queue is empty.");
  }
  PatientQueueEntry top = heap_.front();  // copy of the current root
  index_.erase(top.queueEntryId());
  addStep(trace, "remove", "Extracted root " + describe(top) + " from index 0",
          0, -1, top.queueEntryId(), {});

  const std::size_t last = heap_.size() - 1;
  if (last == 0) {
    heap_.pop_back();
    return top;
  }
  heap_[0] = std::move(heap_[last]);  // move last element into the root hole
  heap_.pop_back();
  index_[heap_[0].queueEntryId()] = 0;
  addStep(trace, "move_last",
          "Moved last element " + describe(heap_[0]) + " to index 0",
          0, static_cast<long long>(last), heap_[0].queueEntryId(), {});
  heapifyDown(0, trace);
  return top;
}

const PatientQueueEntry& MaxHeap::peek() const {
  if (heap_.empty()) {
    throw EngineError(error_codes::kQueueEmpty, "Cannot peek: the queue is empty.");
  }
  return heap_.front();
}

// ---------------------------------------------------------------------------
// Priority update: O(log n) - one directed heapify after an indexed lookup
// ---------------------------------------------------------------------------
bool MaxHeap::updatePriority(const std::string& queueEntryId, int newPriority,
                             OperationTrace* trace) {
  if (!PatientQueueEntry::isValidPriority(newPriority)) {
    throw EngineError(error_codes::kInvalidPriority,
                      "priorityLevel must be an integer between " +
                          std::to_string(PatientQueueEntry::kMinPriority) + " and " +
                          std::to_string(PatientQueueEntry::kMaxPriority) + ".");
  }
  const auto it = index_.find(queueEntryId);
  if (it == index_.end()) {
    throw EngineError(error_codes::kEntryNotFound,
                      "No queue entry with queueEntryId \"" + queueEntryId + "\" exists.");
  }
  const std::size_t position = it->second;
  const int previousPriority = heap_[position].priorityLevel();

  if (previousPriority == newPriority) {
    addStep(trace, "update_priority",
            "Priority of " + queueEntryId + " is already " + std::to_string(newPriority) + " - no movement",
            static_cast<long long>(position), -1, queueEntryId, {});
    return false;
  }

  heap_[position].setPriorityLevel(newPriority);
  const bool raised = newPriority > previousPriority;
  addStep(trace, "update_priority",
          "Priority of " + queueEntryId + " changed from " + std::to_string(previousPriority) +
              " to " + std::to_string(newPriority) + (raised ? " (increase -> heapifyUp)" : " (decrease -> heapifyDown)"),
          static_cast<long long>(position), -1, queueEntryId, {});

  if (raised) {
    heapifyUp(position, trace);    // a higher priority can only move toward the root
  } else {
    heapifyDown(position, trace);  // a lower priority can only move toward the leaves
  }
  return raised;
}

// ---------------------------------------------------------------------------
// Arbitrary removal: O(log n) - replace with last element, then heapify in the
// correct direction (up if it beats the parent, otherwise down).
// ---------------------------------------------------------------------------
PatientQueueEntry MaxHeap::removeById(const std::string& queueEntryId,
                                      OperationTrace* trace) {
  const auto it = index_.find(queueEntryId);
  if (it == index_.end()) {
    throw EngineError(error_codes::kEntryNotFound,
                      "No queue entry with queueEntryId \"" + queueEntryId + "\" exists.");
  }
  const std::size_t position = it->second;
  const std::size_t last = heap_.size() - 1;
  PatientQueueEntry removed = heap_[position];
  index_.erase(queueEntryId);
  addStep(trace, "remove",
          "Removing " + describe(removed) + " from index " + std::to_string(position),
          static_cast<long long>(position), -1, queueEntryId, {});

  if (position != last) {
    heap_[position] = std::move(heap_[last]);
    index_[heap_[position].queueEntryId()] = position;
    addStep(trace, "move_last",
            "Moved last element " + describe(heap_[position]) + " into index " + std::to_string(position),
            static_cast<long long>(position), static_cast<long long>(last),
            heap_[position].queueEntryId(), {});
  }
  heap_.pop_back();

  if (position < heap_.size()) {
    if (position > 0 && higherPriority(heap_[position], heap_[parentIndex(position)])) {
      heapifyUp(position, trace);
    } else {
      heapifyDown(position, trace);
    }
  }
  return removed;
}

// ---------------------------------------------------------------------------
// Floyd's heap construction: O(n)
// ---------------------------------------------------------------------------
void MaxHeap::buildHeap(std::vector<PatientQueueEntry> entries, OperationTrace* trace) {
  // Validate everything first so a bad input never leaves a half-built heap.
  std::unordered_map<std::string, std::size_t> newIndex;
  newIndex.reserve(entries.size());
  for (std::size_t i = 0; i < entries.size(); ++i) {
    entries[i].validate();
    if (!newIndex.emplace(entries[i].queueEntryId(), i).second) {
      throw EngineError(error_codes::kDuplicateEntry,
                        "Duplicate queueEntryId \"" + entries[i].queueEntryId() + "\" in rebuild input.");
    }
  }

  heap_ = std::move(entries);
  index_ = std::move(newIndex);
  const std::size_t n = heap_.size();
  addStep(trace, "build_start",
          "buildHeap with " + std::to_string(n) + " entries: heapifyDown from index " +
              (n > 1 ? std::to_string(n / 2 - 1) : "-") + " down to 0",
          static_cast<long long>(n), -1, {}, {});

  if (n > 1) {
    // Internal nodes are 0 .. n/2-1. Going bottom-up makes every subtree a heap
    // before its root is processed; leaves need no work.
    for (std::size_t i = n / 2; i-- > 0;) {
      heapifyDown(i, trace);
    }
  }
  addStep(trace, "build_done", "Heap construction finished with " + std::to_string(n) + " entries",
          static_cast<long long>(n), -1, {}, {});
}

void MaxHeap::clear() noexcept {
  heap_.clear();
  index_.clear();
}

bool MaxHeap::contains(const std::string& queueEntryId) const noexcept {
  return index_.find(queueEntryId) != index_.end();
}

std::size_t MaxHeap::indexOf(const std::string& queueEntryId) const noexcept {
  const auto it = index_.find(queueEntryId);
  return it == index_.end() ? npos : it->second;
}

// ---------------------------------------------------------------------------
// Non-destructive ordered view: copy the heap and extract from the copy.
// Copying is O(n); n extractions are O(n log n); the original heap is untouched.
// ---------------------------------------------------------------------------
std::vector<PatientQueueEntry> MaxHeap::getOrderedQueue() const {
  std::vector<PatientQueueEntry> ordered;
  ordered.reserve(heap_.size());
  MaxHeap copy = *this;  // deep copy of heap_ and index_
  while (!copy.isEmpty()) {
    ordered.push_back(copy.extractMax());  // no trace on the copy
  }
  return ordered;
}

bool MaxHeap::validate(std::string* reason) const {
  auto fail = [reason](const std::string& message) {
    if (reason != nullptr) *reason = message;
    return false;
  };
  if (index_.size() != heap_.size()) {
    return fail("index map size (" + std::to_string(index_.size()) + ") differs from heap size (" +
                std::to_string(heap_.size()) + ")");
  }
  for (std::size_t i = 0; i < heap_.size(); ++i) {
    const PatientQueueEntry& entry = heap_[i];
    if (!PatientQueueEntry::isValidPriority(entry.priorityLevel())) {
      return fail("heap[" + std::to_string(i) + "] has invalid priority " +
                  std::to_string(entry.priorityLevel()));
    }
    const auto it = index_.find(entry.queueEntryId());
    if (it == index_.end()) {
      return fail("heap entry " + entry.queueEntryId() + " is missing from the index map");
    }
    if (it->second != i) {
      return fail("index map points " + entry.queueEntryId() + " to " + std::to_string(it->second) +
                  " but it is at index " + std::to_string(i));
    }
    if (i > 0) {
      const std::size_t parent = parentIndex(i);
      if (higherPriority(heap_[i], heap_[parent])) {
        return fail("heap property violated: child " + heap_[i].queueEntryId() + " at index " +
                    std::to_string(i) + " outranks parent " + heap_[parent].queueEntryId() +
                    " at index " + std::to_string(parent));
      }
    }
  }
  return true;
}

}  // namespace mediqueue
