// Unit tests for PatientQueueEntry comparison rules and the indexed MaxHeap.

#include "test_framework.h"
#include "test_helpers.h"

#include <algorithm>
#include <cstdint>
#include <string>
#include <vector>

using mediqueue::EngineError;
using mediqueue::MaxHeap;
using mediqueue::OperationTrace;
using mediqueue::PatientQueueEntry;
using mqtest::joinIds;
using mqtest::makeEntry;
using mqtest::orderedIds;

namespace {

bool traceHas(const OperationTrace& trace, const std::string& action) {
  for (const auto& step : trace.steps()) {
    if (step.action == action) return true;
  }
  return false;
}

}  // namespace

TEST_CASE(model_priority_names_and_comparator) {
  CHECK_EQ(std::string(PatientQueueEntry::priorityName(5)), std::string("Critical"));
  CHECK_EQ(std::string(PatientQueueEntry::priorityName(4)), std::string("High"));
  CHECK_EQ(std::string(PatientQueueEntry::priorityName(3)), std::string("Moderate"));
  CHECK_EQ(std::string(PatientQueueEntry::priorityName(2)), std::string("Low"));
  CHECK_EQ(std::string(PatientQueueEntry::priorityName(1)), std::string("Routine"));
  CHECK(PatientQueueEntry::isValidPriority(1));
  CHECK(PatientQueueEntry::isValidPriority(5));
  CHECK(!PatientQueueEntry::isValidPriority(0));
  CHECK(!PatientQueueEntry::isValidPriority(6));

  const PatientQueueEntry critical = makeEntry("critical", 5, 99);
  const PatientQueueEntry high = makeEntry("high", 4, 1);
  const PatientQueueEntry early = makeEntry("early", 3, 10);
  const PatientQueueEntry late = makeEntry("late", 3, 20);
  const PatientQueueEntry sameSeqB = makeEntry("T-B", 3, 30);
  const PatientQueueEntry sameSeqA = makeEntry("T-A", 3, 30);

  CHECK(PatientQueueEntry::hasHigherPriority(critical, high));       // priority dominates arrival
  CHECK(!PatientQueueEntry::hasHigherPriority(high, critical));
  CHECK(PatientQueueEntry::hasHigherPriority(early, late));          // FIFO on equal priority
  CHECK(!PatientQueueEntry::hasHigherPriority(late, early));
  CHECK(PatientQueueEntry::hasHigherPriority(sameSeqA, sameSeqB));   // deterministic ID tie-break
  CHECK(!PatientQueueEntry::hasHigherPriority(sameSeqB, sameSeqA));

  // JSON form contains only scheduling fields (no sensitive patient details).
  const auto json = critical.toJson();
  CHECK_EQ(json.at("queueEntryId").get<std::string>(), std::string("critical"));
  CHECK_EQ(json.at("priorityLevel").get<int>(), 5);
  CHECK_EQ(json.at("priorityName").get<std::string>(), std::string("Critical"));
  CHECK_EQ(json.at("arrivalSequence").get<long long>(), 99LL);
  CHECK(!json.contains("fullName"));
  CHECK(!json.contains("phone"));
  CHECK(!json.contains("diagnosis"));
}

TEST_CASE(insert_peek_and_basic_queries) {
  MaxHeap heap;
  CHECK(heap.isEmpty());
  CHECK_EQ(heap.size(), std::size_t{0});
  CHECK(heap.validate());
  CHECK(!heap.contains("A"));

  CHECK(heap.insert(makeEntry("A", 3, 10)));
  CHECK(heap.insert(makeEntry("B", 5, 20)));
  CHECK(heap.insert(makeEntry("C", 1, 30)));

  CHECK(!heap.isEmpty());
  CHECK_EQ(heap.size(), std::size_t{3});
  CHECK_EQ(heap.peek().queueEntryId(), std::string("B"));
  CHECK_EQ(heap.getHeapArray().front().queueEntryId(), std::string("B"));
  CHECK(heap.contains("A"));
  CHECK(!heap.contains("missing"));
  CHECK_EQ(heap.indexOf("B"), std::size_t{0});
  CHECK(heap.indexOf("missing") == MaxHeap::npos);
  CHECK(heap.validate());
}

TEST_CASE(fifo_tie_breaking_on_equal_priority) {
  MaxHeap heap;
  heap.insert(makeEntry("late", 3, 30));
  heap.insert(makeEntry("early", 3, 10));
  heap.insert(makeEntry("middle", 3, 20));
  heap.insert(makeEntry("critical", 5, 99));
  heap.insert(makeEntry("routine", 1, 1));

  CHECK_EQ(orderedIds(heap), std::string("critical,early,middle,late,routine"));
  CHECK(heap.validate());

  CHECK_EQ(heap.extractMax().queueEntryId(), std::string("critical"));
  CHECK_EQ(heap.extractMax().queueEntryId(), std::string("early"));
  CHECK_EQ(heap.extractMax().queueEntryId(), std::string("middle"));
  CHECK_EQ(heap.extractMax().queueEntryId(), std::string("late"));
  CHECK_EQ(heap.extractMax().queueEntryId(), std::string("routine"));
  CHECK(heap.isEmpty());
  CHECK(heap.validate());
}

TEST_CASE(extract_max_returns_highest_priority_first) {
  MaxHeap heap;
  heap.insert(makeEntry("A", 1, 1));
  heap.insert(makeEntry("B", 3, 2));
  heap.insert(makeEntry("C", 5, 3));
  heap.insert(makeEntry("D", 3, 4));
  heap.insert(makeEntry("E", 4, 5));

  CHECK_EQ(orderedIds(heap), std::string("C,E,B,D,A"));
  const std::vector<std::string> expected = {"C", "E", "B", "D", "A"};
  for (const std::string& id : expected) {
    CHECK_EQ(heap.peek().queueEntryId(), id);
    CHECK_EQ(heap.extractMax().queueEntryId(), id);
    CHECK(heap.validate());
    CHECK(!heap.contains(id));
  }
  CHECK(heap.isEmpty());
  CHECK_EQ(heap.size(), std::size_t{0});
}

TEST_CASE(deterministic_id_tie_breaker) {
  MaxHeap heap;
  heap.insert(makeEntry("T-B", 2, 7));
  heap.insert(makeEntry("T-A", 2, 7));
  CHECK_EQ(heap.peek().queueEntryId(), std::string("T-A"));
  CHECK_EQ(orderedIds(heap), std::string("T-A,T-B"));
  CHECK(heap.validate());
}

TEST_CASE(priority_increase_moves_entry_to_correct_position) {
  MaxHeap heap;
  heap.insert(makeEntry("A", 1, 1));
  heap.insert(makeEntry("B", 2, 2));
  heap.insert(makeEntry("C", 3, 3));
  heap.insert(makeEntry("D", 2, 4));
  CHECK_EQ(heap.peek().queueEntryId(), std::string("C"));
  const std::size_t positionBefore = heap.indexOf("A");
  CHECK(positionBefore > 0);

  OperationTrace trace;
  const bool raised = heap.updatePriority("A", 5, &trace);
  CHECK(raised);
  CHECK(heap.validate());
  CHECK_EQ(heap.peek().queueEntryId(), std::string("A"));
  CHECK_EQ(heap.indexOf("A"), std::size_t{0});
  CHECK_EQ(heap.size(), std::size_t{4});
  CHECK_EQ(orderedIds(heap), std::string("A,C,B,D"));
  CHECK(traceHas(trace, "update_priority"));
  CHECK(traceHas(trace, "heapify_up"));
  CHECK(traceHas(trace, "swap"));
  CHECK(traceHas(trace, "compare"));
}

TEST_CASE(priority_decrease_moves_entry_down) {
  MaxHeap heap;
  heap.insert(makeEntry("A", 5, 1));
  heap.insert(makeEntry("B", 4, 2));
  heap.insert(makeEntry("C", 3, 3));
  heap.insert(makeEntry("D", 2, 4));
  heap.insert(makeEntry("E", 1, 5));
  CHECK_EQ(heap.peek().queueEntryId(), std::string("A"));
  CHECK_EQ(heap.indexOf("A"), std::size_t{0});

  OperationTrace trace;
  const bool raised = heap.updatePriority("A", 1, &trace);
  CHECK(!raised);  // priority was lowered
  CHECK(heap.validate());
  CHECK_EQ(heap.peek().queueEntryId(), std::string("B"));
  CHECK_EQ(heap.indexOf("A"), std::size_t{3});
  // A(priority 1, arrival 1) still precedes E(priority 1, arrival 5) by FIFO.
  CHECK_EQ(orderedIds(heap), std::string("B,C,D,A,E"));
  CHECK(traceHas(trace, "update_priority"));
  CHECK(traceHas(trace, "heapify_down"));
  CHECK(traceHas(trace, "swap"));
}

TEST_CASE(priority_update_same_value_and_errors) {
  MaxHeap heap;
  heap.insert(makeEntry("A", 3, 1));
  heap.insert(makeEntry("B", 2, 2));

  const bool raised = heap.updatePriority("A", 3);
  CHECK(!raised);
  CHECK_EQ(heap.peek().queueEntryId(), std::string("A"));

  CHECK_THROWS_CODE(heap.updatePriority("ghost", 4), "ENTRY_NOT_FOUND");
  CHECK_THROWS_CODE(heap.updatePriority("A", 0), "INVALID_PRIORITY");
  CHECK_THROWS_CODE(heap.updatePriority("A", 6), "INVALID_PRIORITY");
  CHECK_THROWS_CODE(heap.updatePriority("A", -2), "INVALID_PRIORITY");
  CHECK_EQ(heap.peek().priorityLevel(), 3);
  CHECK(heap.validate());
}

TEST_CASE(duplicate_and_invalid_entries_are_rejected) {
  MaxHeap heap;
  heap.insert(makeEntry("A", 3, 1));

  CHECK_THROWS_CODE(heap.insert(makeEntry("A", 5, 2)), "DUPLICATE_ENTRY");
  CHECK_EQ(heap.size(), std::size_t{1});
  CHECK_EQ(heap.peek().priorityLevel(), 3);

  CHECK_THROWS_CODE(heap.insert(makeEntry("B", 0, 3)), "INVALID_PRIORITY");
  CHECK_THROWS_CODE(heap.insert(makeEntry("B", 6, 3)), "INVALID_PRIORITY");
  CHECK_THROWS_CODE(heap.insert(makeEntry("", 3, 3)), "VALIDATION_ERROR");
  CHECK_THROWS_CODE(heap.insert(makeEntry("B", 3, 0)), "VALIDATION_ERROR");
  CHECK_THROWS_CODE(heap.insert(makeEntry("B", 3, 5, /*departmentId=*/0)), "INVALID_DEPARTMENT");
  CHECK_EQ(heap.size(), std::size_t{1});
  CHECK(heap.validate());

  PatientQueueEntry entry = makeEntry("Z", 3, 1);
  CHECK_THROWS_CODE(entry.setPriorityLevel(9), "INVALID_PRIORITY");
  CHECK_EQ(entry.priorityLevel(), 3);
  entry.setPriorityLevel(4);
  CHECK_EQ(entry.priorityLevel(), 4);
}

TEST_CASE(empty_heap_operations) {
  MaxHeap heap;
  CHECK(heap.isEmpty());
  CHECK_EQ(heap.size(), std::size_t{0});
  CHECK_THROWS_CODE(heap.peek(), "QUEUE_EMPTY");
  CHECK_THROWS_CODE(heap.extractMax(), "QUEUE_EMPTY");
  CHECK_THROWS_CODE(heap.removeById("A"), "ENTRY_NOT_FOUND");
  CHECK(!heap.contains("A"));
  CHECK(heap.getOrderedQueue().empty());
  CHECK(heap.getHeapArray().empty());
  CHECK(heap.validate());
  heap.clear();
  CHECK(heap.isEmpty());
  CHECK(heap.validate());
}

TEST_CASE(arbitrary_removal_middle_element) {
  MaxHeap heap;
  const char* ids[] = {"A", "B", "C", "D", "E", "F", "G"};
  const int priorities[] = {1, 4, 2, 5, 3, 2, 1};
  for (int i = 0; i < 7; ++i) {
    heap.insert(makeEntry(ids[i], priorities[i], i + 1));
  }
  CHECK_EQ(orderedIds(heap), std::string("D,B,E,C,F,A,G"));
  const std::size_t middlePosition = heap.indexOf("E");
  CHECK(middlePosition > 0);
  CHECK(middlePosition < heap.size() - 1);

  OperationTrace trace;
  const PatientQueueEntry removed = heap.removeById("E", &trace);
  CHECK_EQ(removed.queueEntryId(), std::string("E"));
  CHECK_EQ(removed.priorityLevel(), 3);
  CHECK(heap.validate());
  CHECK_EQ(heap.size(), std::size_t{6});
  CHECK(!heap.contains("E"));
  CHECK(heap.indexOf("E") == MaxHeap::npos);
  CHECK_EQ(orderedIds(heap), std::string("D,B,C,F,A,G"));
  CHECK(traceHas(trace, "remove"));
  CHECK(traceHas(trace, "move_last"));
}

TEST_CASE(leaf_deletion_and_root_deletion_by_id) {
  MaxHeap heap;
  heap.insert(makeEntry("X", 5, 1));
  heap.insert(makeEntry("Y", 3, 2));
  heap.insert(makeEntry("Z", 1, 3));  // leaf at index 2

  CHECK_EQ(heap.indexOf("Z"), std::size_t{2});
  CHECK_EQ(heap.removeById("Z").queueEntryId(), std::string("Z"));
  CHECK(heap.validate());
  CHECK_EQ(heap.size(), std::size_t{2});
  CHECK_EQ(orderedIds(heap), std::string("X,Y"));

  // Root deletion through removeById (not extractMax).
  CHECK_EQ(heap.indexOf("X"), std::size_t{0});
  CHECK_EQ(heap.removeById("X").queueEntryId(), std::string("X"));
  CHECK(heap.validate());
  CHECK_EQ(heap.size(), std::size_t{1});
  CHECK_EQ(heap.peek().queueEntryId(), std::string("Y"));
  CHECK_EQ(heap.indexOf("Y"), std::size_t{0});

  // Removing the only element empties the heap.
  CHECK_EQ(heap.removeById("Y").queueEntryId(), std::string("Y"));
  CHECK(heap.isEmpty());
  CHECK(heap.validate());
}

TEST_CASE(remove_missing_id_throws) {
  MaxHeap heap;
  heap.insert(makeEntry("A", 2, 1));
  CHECK_THROWS_CODE(heap.removeById("nope"), "ENTRY_NOT_FOUND");
  CHECK_EQ(heap.size(), std::size_t{1});
  CHECK(heap.validate());
}

TEST_CASE(build_heap_from_unsorted_entries) {
  std::vector<PatientQueueEntry> input;
  for (int i = 0; i < 30; ++i) {
    input.push_back(makeEntry("P" + std::to_string(i), 1 + (i * 7) % 5, 100 - i,
                              /*departmentId=*/1, /*tokenNumber=*/i + 1));
  }
  std::vector<PatientQueueEntry> expected = input;
  std::sort(expected.begin(), expected.end(), [](const PatientQueueEntry& a, const PatientQueueEntry& b) {
    return PatientQueueEntry::hasHigherPriority(a, b);
  });

  MaxHeap heap;
  heap.insert(makeEntry("OLD", 5, 1));  // must be replaced by buildHeap
  OperationTrace trace;
  heap.buildHeap(input, &trace);

  CHECK(heap.validate());
  CHECK_EQ(heap.size(), std::size_t{30});
  CHECK(!heap.contains("OLD"));
  CHECK(heap.contains("P0"));
  CHECK_EQ(heap.peek().queueEntryId(), expected.front().queueEntryId());
  CHECK_EQ(orderedIds(heap), joinIds(mqtest::idsOf(expected)));
  CHECK(traceHas(trace, "build_start"));
  CHECK(traceHas(trace, "build_done"));
  CHECK(traceHas(trace, "heapify_down"));
  CHECK(trace.size() > 3);
}

TEST_CASE(build_heap_rejects_bad_input_without_touching_existing_heap) {
  MaxHeap heap;
  heap.insert(makeEntry("KEEP", 4, 1));

  std::vector<PatientQueueEntry> duplicates = {makeEntry("X", 2, 2), makeEntry("X", 3, 3)};
  CHECK_THROWS_CODE(heap.buildHeap(duplicates), "DUPLICATE_ENTRY");
  CHECK_EQ(heap.size(), std::size_t{1});
  CHECK_EQ(heap.peek().queueEntryId(), std::string("KEEP"));

  std::vector<PatientQueueEntry> badPriority = {makeEntry("Y", 9, 2)};
  CHECK_THROWS_CODE(heap.buildHeap(badPriority), "INVALID_PRIORITY");
  CHECK_EQ(heap.size(), std::size_t{1});
  CHECK_EQ(heap.peek().queueEntryId(), std::string("KEEP"));
  CHECK(heap.validate());
}

TEST_CASE(ordered_queue_is_non_destructive) {
  MaxHeap heap;
  heap.insert(makeEntry("A", 1, 1));
  heap.insert(makeEntry("B", 3, 2));
  heap.insert(makeEntry("C", 5, 3));
  heap.insert(makeEntry("D", 3, 4));
  heap.insert(makeEntry("E", 4, 5));
  heap.insert(makeEntry("F", 2, 6));

  const std::vector<PatientQueueEntry> before = heap.getHeapArray();
  const std::vector<PatientQueueEntry> ordered = heap.getOrderedQueue();

  CHECK_EQ(joinIds(mqtest::idsOf(ordered)), std::string("C,E,B,D,F,A"));
  CHECK_EQ(ordered.size(), std::size_t{6});
  CHECK_EQ(heap.size(), before.size());
  CHECK_EQ(heap.peek().queueEntryId(), before.front().queueEntryId());
  for (std::size_t i = 0; i < before.size(); ++i) {
    CHECK_EQ(heap.getHeapArray()[i].queueEntryId(), before[i].queueEntryId());
  }
  // Calling it twice gives the same result and still leaves the heap intact.
  CHECK_EQ(orderedIds(heap), std::string("C,E,B,D,F,A"));
  CHECK(heap.validate());

  // Ordered entries come out in non-increasing service order.
  for (std::size_t i = 1; i < ordered.size(); ++i) {
    CHECK(!PatientQueueEntry::hasHigherPriority(ordered[i], ordered[i - 1]));
  }
}

TEST_CASE(clear_removes_everything) {
  MaxHeap heap;
  heap.insert(makeEntry("A", 3, 1));
  heap.insert(makeEntry("B", 5, 2));
  heap.clear();
  CHECK(heap.isEmpty());
  CHECK_EQ(heap.size(), std::size_t{0});
  CHECK(!heap.contains("A"));
  CHECK(heap.indexOf("B") == MaxHeap::npos);
  CHECK(heap.validate());
  CHECK(heap.insert(makeEntry("C", 2, 3)));
  CHECK_EQ(heap.peek().queueEntryId(), std::string("C"));
}

TEST_CASE(operation_trace_is_bounded) {
  MaxHeap heap;
  heap.insert(makeEntry("LOW", 1, 1));

  OperationTrace trace(3);  // keep at most 3 steps
  heap.insert(makeEntry("HIGH", 5, 2), &trace);
  // insert = 4 steps (insert, heapify_up, compare, swap) -> truncated to 3.
  CHECK(trace.truncated());
  CHECK_EQ(trace.size(), std::size_t{3});
  CHECK(heap.validate());

  OperationTrace full;
  heap.extractMax(&full);
  CHECK(!full.truncated());
  CHECK(traceHas(full, "remove"));
}

TEST_CASE(large_dataset_insert_and_extract_all) {
  MaxHeap heap;
  constexpr int kCount = 4000;
  std::vector<PatientQueueEntry> input;
  input.reserve(kCount);

  std::uint64_t state = 88172645463325252ULL;  // xorshift64 - deterministic
  auto nextRandom = [&state]() {
    state ^= state << 13;
    state ^= state >> 7;
    state ^= state << 17;
    return state;
  };

  for (int i = 0; i < kCount; ++i) {
    const int priority = 1 + static_cast<int>(nextRandom() % 5);
    const long long arrival = 1 + static_cast<long long>(nextRandom() % 500);
    input.push_back(makeEntry("L-" + std::to_string(i), priority, arrival, 1, i + 1));
    CHECK(heap.insert(input.back()));
    if (i % 500 == 0) CHECK(heap.validate());
  }
  CHECK(heap.validate());
  CHECK_EQ(heap.size(), std::size_t{kCount});

  std::vector<PatientQueueEntry> expected = input;
  std::sort(expected.begin(), expected.end(), [](const PatientQueueEntry& a, const PatientQueueEntry& b) {
    return PatientQueueEntry::hasHigherPriority(a, b);
  });

  int extracted = 0;
  bool hasPrevious = false;
  PatientQueueEntry previous;
  while (!heap.isEmpty()) {
    const PatientQueueEntry entry = heap.extractMax();
    CHECK_EQ(entry.queueEntryId(), expected[static_cast<std::size_t>(extracted)].queueEntryId());
    if (hasPrevious) {
      // Service order must never increase: the new entry cannot outrank the previous one.
      CHECK(!PatientQueueEntry::hasHigherPriority(entry, previous));
    }
    previous = entry;
    hasPrevious = true;
    ++extracted;
    if (extracted % 500 == 0) CHECK(heap.validate());
  }
  CHECK_EQ(extracted, kCount);
  CHECK(heap.isEmpty());
  CHECK(heap.validate());
}
