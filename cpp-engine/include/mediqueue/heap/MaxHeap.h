#pragma once
// MaxHeap - a custom indexed binary Max Heap for patient queue entries.
//
// Storage
//   heap_  : std::vector<PatientQueueEntry> in level order (array form of the tree)
//   index_ : std::unordered_map<queueEntryId, heap position> for O(1) expected lookup
//
// Ordering (see PatientQueueEntry::hasHigherPriority):
//   higher priorityLevel first; on ties smaller arrivalSequence first (FIFO);
//   on full ties lexicographically smaller queueEntryId first.
//
// No STL heap algorithm is used anywhere: insert, extractMax, heapifyUp,
// heapifyDown, swapNodes and buildHeap are implemented by hand.
//
// Complexity
//   insert            O(log n)      append + heapifyUp
//   extractMax        O(log n)      move last to root + heapifyDown
//   peek              O(1)          heap_.front()
//   updatePriority    O(log n)      index lookup + one heapify (up or down)
//   removeById        O(log n)      index lookup + swap with last + one heapify
//   contains / indexOf O(1) expected unordered_map lookup
//   buildHeap         O(n)          Floyd bottom-up heapifyDown
//   getOrderedQueue   O(n log n)    extracts from a copy (non-destructive)
//   validate          O(n)          tests/debug only

#include <cstddef>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

#include "mediqueue/core/EngineError.h"
#include "mediqueue/models/PatientQueueEntry.h"

namespace mediqueue {

// One step of an operation trace (bounded). Used by the DSA visualiser and tests.
struct TraceStep {
  std::string action;   // insert, compare, swap, heapify_up, heapify_down, move_last, ...
  std::string detail;   // human-readable explanation
  long long indexA = -1;
  long long indexB = -1;
  std::string idA;
  std::string idB;

  nlohmann::json toJson() const;
};

// Bounded collector so a single request can never return an unbounded trace.
class OperationTrace {
public:
  explicit OperationTrace(std::size_t maxSteps = 256) : maxSteps_(maxSteps) {}

  void add(TraceStep step);
  bool truncated() const noexcept { return truncated_; }
  std::size_t size() const noexcept { return steps_.size(); }
  const std::vector<TraceStep>& steps() const noexcept { return steps_; }
  void clear() noexcept { steps_.clear(); truncated_ = false; }

private:
  std::vector<TraceStep> steps_;
  std::size_t maxSteps_;
  bool truncated_ = false;
};

class MaxHeap {
public:
  static constexpr std::size_t npos = static_cast<std::size_t>(-1);

  MaxHeap() = default;

  // ---- core operations -------------------------------------------------

  // Insert a copy of `entry`. Throws DUPLICATE_ENTRY when the ID exists and
  // VALIDATION_ERROR / INVALID_PRIORITY for invalid fields. Returns true.
  bool insert(const PatientQueueEntry& entry, OperationTrace* trace = nullptr);

  // Remove and return the highest-priority entry (root). Throws QUEUE_EMPTY.
  PatientQueueEntry extractMax(OperationTrace* trace = nullptr);

  // Read the highest-priority entry without changing the heap. Throws QUEUE_EMPTY.
  const PatientQueueEntry& peek() const;

  // Change the priority of an existing entry. Supports increases (heapifyUp)
  // and decreases (heapifyDown). Returns true when the priority was raised,
  // false when it was lowered or unchanged. Throws ENTRY_NOT_FOUND / INVALID_PRIORITY.
  bool updatePriority(const std::string& queueEntryId, int newPriority,
                      OperationTrace* trace = nullptr);

  // Remove an entry at any position: move the last element into the hole,
  // then restore the heap in the correct direction. Throws ENTRY_NOT_FOUND.
  PatientQueueEntry removeById(const std::string& queueEntryId,
                               OperationTrace* trace = nullptr);

  // Replace the heap with `entries` using Floyd's O(n) bottom-up construction.
  // The heap is not modified when validation fails (duplicate IDs, bad fields).
  void buildHeap(std::vector<PatientQueueEntry> entries, OperationTrace* trace = nullptr);

  // Remove every element.
  void clear() noexcept;

  // ---- queries ---------------------------------------------------------

  bool contains(const std::string& queueEntryId) const noexcept;
  bool isEmpty() const noexcept { return heap_.empty(); }
  std::size_t size() const noexcept { return heap_.size(); }

  // Level-order array (the actual heap storage), read-only.
  const std::vector<PatientQueueEntry>& getHeapArray() const noexcept { return heap_; }

  // Non-destructive: returns entries in service order by extracting from a copy.
  std::vector<PatientQueueEntry> getOrderedQueue() const;

  // Current position of an ID, or npos when absent. Expected O(1).
  std::size_t indexOf(const std::string& queueEntryId) const noexcept;

  // Verify heap invariant + index-map consistency (tools and tests). O(n).
  bool validate(std::string* reason = nullptr) const;

  // ---- structural helpers ---------------------------------------------
  // Public so tests and buildHeap can use them directly. They keep heap_ and
  // index_ consistent; callers must otherwise respect the heap invariant.

  void heapifyUp(std::size_t index, OperationTrace* trace = nullptr);
  void heapifyDown(std::size_t index, OperationTrace* trace = nullptr);
  void swapNodes(std::size_t a, std::size_t b, OperationTrace* trace = nullptr);

  static std::size_t parentIndex(std::size_t index) noexcept { return (index - 1) / 2; }
  static std::size_t leftChildIndex(std::size_t index) noexcept { return 2 * index + 1; }
  static std::size_t rightChildIndex(std::size_t index) noexcept { return 2 * index + 2; }

  static bool higherPriority(const PatientQueueEntry& a, const PatientQueueEntry& b) noexcept {
    return PatientQueueEntry::hasHigherPriority(a, b);
  }

private:
  std::vector<PatientQueueEntry> heap_;
  std::unordered_map<std::string, std::size_t> index_;
};

}  // namespace mediqueue
