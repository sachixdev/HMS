// Randomized tests: compare the indexed MaxHeap and DepartmentQueueManager
// against a simple, obviously-correct reference implementation (a linear vector
// scan) and verify heap invariants + index-map consistency after every step.

#include "test_framework.h"
#include "test_helpers.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <map>
#include <random>
#include <string>
#include <vector>

using mediqueue::DepartmentQueueManager;
using mediqueue::MaxHeap;
using mediqueue::PatientQueueEntry;
using mqtest::idsOf;
using mqtest::joinIds;
using mqtest::makeEntry;
using mqtest::orderedIds;

namespace {

// Trusted reference: a plain vector searched linearly. Not efficient, but easy
// to verify by inspection.
struct ReferenceQueue {
  std::vector<PatientQueueEntry> items;

  bool contains(const std::string& id) const { return indexOf(id) != items.size(); }

  std::size_t indexOf(const std::string& id) const {
    for (std::size_t i = 0; i < items.size(); ++i) {
      if (items[i].queueEntryId() == id) return i;
    }
    return items.size();
  }

  void insert(const PatientQueueEntry& entry) { items.push_back(entry); }

  std::size_t bestIndex() const {
    std::size_t best = 0;
    for (std::size_t i = 1; i < items.size(); ++i) {
      if (PatientQueueEntry::hasHigherPriority(items[i], items[best])) best = i;
    }
    return best;
  }

  PatientQueueEntry peek() const { return items[bestIndex()]; }

  PatientQueueEntry extractMax() {
    const std::size_t at = bestIndex();
    const PatientQueueEntry entry = items[at];
    items.erase(items.begin() + static_cast<std::ptrdiff_t>(at));
    return entry;
  }

  void updatePriority(const std::string& id, int priority) {
    items[indexOf(id)].setPriorityLevel(priority);
  }

  PatientQueueEntry removeById(const std::string& id) {
    const std::size_t at = indexOf(id);
    const PatientQueueEntry entry = items[at];
    items.erase(items.begin() + static_cast<std::ptrdiff_t>(at));
    return entry;
  }

  std::string orderedIds() const {
    std::vector<PatientQueueEntry> copy = items;
    std::sort(copy.begin(), copy.end(), [](const PatientQueueEntry& a, const PatientQueueEntry& b) {
      return PatientQueueEntry::hasHigherPriority(a, b);
    });
    return joinIds(idsOf(copy));
  }
};

}  // namespace

TEST_CASE(randomized_heap_operations_match_reference) {
  const std::uint32_t seeds[] = {1u, 12345u, 20261228u, 987654321u};
  constexpr int kSteps = 2500;

  for (const std::uint32_t seed : seeds) {
    std::mt19937 rng(seed);
    MaxHeap heap;
    ReferenceQueue reference;
    int nextId = 0;

    for (int step = 0; step < kSteps; ++step) {
      const int op = static_cast<int>(rng() % 100);
      const bool queueEmpty = reference.items.empty();

      if (queueEmpty || op < 45) {
        const std::string id = "R-" + std::to_string(seed) + "-" + std::to_string(nextId++);
        const PatientQueueEntry entry =
            makeEntry(id, 1 + static_cast<int>(rng() % 5),
                      1 + static_cast<long long>(rng() % 400), 1, nextId);
        CHECK(heap.insert(entry));
        reference.insert(entry);
        CHECK_EQ(heap.peek().queueEntryId(), reference.peek().queueEntryId());
      } else if (op < 65) {
        const PatientQueueEntry expected = reference.extractMax();
        const PatientQueueEntry actual = heap.extractMax();
        CHECK_EQ(actual.queueEntryId(), expected.queueEntryId());
        CHECK_EQ(actual.priorityLevel(), expected.priorityLevel());
        CHECK_EQ(actual.arrivalSequence(), expected.arrivalSequence());
      } else if (op < 82) {
        const std::size_t pick = rng() % reference.items.size();
        const std::string id = reference.items[pick].queueEntryId();
        const int previousPriority = reference.items[pick].priorityLevel();
        const int newPriority = 1 + static_cast<int>(rng() % 5);
        const bool expectedRaised = newPriority > previousPriority;
        const bool raised = heap.updatePriority(id, newPriority);
        reference.updatePriority(id, newPriority);
        CHECK_EQ(raised, expectedRaised);
      } else if (op < 96) {
        const std::size_t pick = rng() % reference.items.size();
        const std::string id = reference.items[pick].queueEntryId();
        CHECK_EQ(heap.contains(id), reference.contains(id));
        const PatientQueueEntry expected = reference.removeById(id);
        const PatientQueueEntry actual = heap.removeById(id);
        CHECK_EQ(actual.queueEntryId(), expected.queueEntryId());
        CHECK(!heap.contains(id));
      } else {
        CHECK_EQ(heap.peek().queueEntryId(), reference.peek().queueEntryId());
      }

      // Heap invariant + index-map consistency after EVERY operation.
      std::string reason;
      if (!heap.validate(&reason)) {
        CHECK_EQ(reason, std::string("heap must remain valid"));
        break;
      }
      CHECK_EQ(heap.size(), reference.items.size());

      if (step % 40 == 0) {
        CHECK_EQ(orderedIds(heap), reference.orderedIds());
        if (!heap.isEmpty()) {
          CHECK_EQ(heap.peek().queueEntryId(), reference.peek().queueEntryId());
          CHECK_EQ(heap.indexOf(heap.peek().queueEntryId()), std::size_t{0});
        }
      }
    }

    // Drain everything at the end and compare the complete service order.
    CHECK_EQ(orderedIds(heap), reference.orderedIds());
    while (!heap.isEmpty()) {
      const PatientQueueEntry actual = heap.extractMax();
      const PatientQueueEntry expected = reference.extractMax();
      CHECK_EQ(actual.queueEntryId(), expected.queueEntryId());
    }
    CHECK(heap.isEmpty());
    CHECK(heap.validate());
  }
}

TEST_CASE(randomized_build_heap_matches_reference) {
  std::mt19937 rng(777u);
  for (int round = 0; round < 60; ++round) {
    const int count = static_cast<int>(rng() % 120);
    std::vector<PatientQueueEntry> entries;
    entries.reserve(static_cast<std::size_t>(count));
    for (int i = 0; i < count; ++i) {
      entries.push_back(makeEntry("B-" + std::to_string(round) + "-" + std::to_string(i),
                                  1 + static_cast<int>(rng() % 5),
                                  1 + static_cast<long long>(rng() % 50)));
    }
    std::vector<PatientQueueEntry> expected = entries;
    std::sort(expected.begin(), expected.end(), [](const PatientQueueEntry& a, const PatientQueueEntry& b) {
      return PatientQueueEntry::hasHigherPriority(a, b);
    });

    MaxHeap heap;
    heap.buildHeap(entries);  // entries passed by value on purpose
    CHECK(heap.validate());
    CHECK_EQ(heap.size(), static_cast<std::size_t>(count));
    CHECK_EQ(orderedIds(heap), joinIds(idsOf(expected)));

    for (std::size_t i = 0; i < expected.size(); ++i) {
      CHECK_EQ(heap.extractMax().queueEntryId(), expected[i].queueEntryId());
      CHECK(heap.validate());
    }
    CHECK(heap.isEmpty());
  }
}

TEST_CASE(randomized_department_operations_match_reference) {
  DepartmentQueueManager manager;
  std::map<int, ReferenceQueue> refs;
  const int departments[] = {1, 2, 3, 4, 5, 6};
  std::mt19937 rng(4242u);
  int nextId = 0;

  for (int step = 0; step < 1500; ++step) {
    const int dept = departments[rng() % 6];
    const int op = static_cast<int>(rng() % 100);
    ReferenceQueue& ref = refs[dept];

    if (ref.items.empty() || op < 50) {
      const std::string id = "D" + std::to_string(dept) + "-" + std::to_string(nextId++);
      const PatientQueueEntry entry =
          makeEntry(id, 1 + static_cast<int>(rng() % 5), 1 + static_cast<long long>(rng() % 300),
                    dept, nextId);
      manager.insert(dept, entry);
      ref.insert(entry);
    } else if (op < 70) {
      const PatientQueueEntry expected = ref.extractMax();
      const PatientQueueEntry actual = manager.extractMax(dept);
      CHECK_EQ(actual.queueEntryId(), expected.queueEntryId());
    } else if (op < 85) {
      const std::size_t pick = rng() % ref.items.size();
      const std::string id = ref.items[pick].queueEntryId();
      const int newPriority = 1 + static_cast<int>(rng() % 5);
      manager.updatePriority(dept, id, newPriority);
      ref.updatePriority(id, newPriority);
    } else if (op < 95) {
      const std::size_t pick = rng() % ref.items.size();
      const std::string id = ref.items[pick].queueEntryId();
      const PatientQueueEntry expected = ref.removeById(id);
      const PatientQueueEntry actual = manager.removeById(dept, id);
      CHECK_EQ(actual.queueEntryId(), expected.queueEntryId());
    } else {
      CHECK_EQ(manager.peek(dept).queueEntryId(), ref.peek().queueEntryId());
    }

    if (step % 50 == 0) {
      for (const int d : departments) {
        const ReferenceQueue& queue = refs[d];
        CHECK_EQ(manager.sizeOf(d), queue.items.size());
        std::string managerOrder;
        if (const MaxHeap* heap = manager.findHeap(d)) managerOrder = orderedIds(*heap);
        CHECK_EQ(managerOrder, queue.orderedIds());
        if (!queue.items.empty()) {
          CHECK_EQ(manager.peek(d).queueEntryId(), queue.peek().queueEntryId());
        } else {
          CHECK_THROWS_CODE(manager.peek(d), "QUEUE_EMPTY");
        }
      }
      std::string reason;
      if (!manager.validateAll(&reason)) CHECK_EQ(reason, std::string("all departments must stay valid"));
    }
  }
}
