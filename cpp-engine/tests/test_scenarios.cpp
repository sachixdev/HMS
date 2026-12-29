// Required demonstration scenarios:
//   1. Patient A (priority 1), B (3), C (5), D (3), E (4) -> service order C, E, B, D, A
//   2. Escalation scenario: updating a patient's priority moves it to the correct heap position
//   3. Replay of the seeded Cardiology queue from Phase 1 (fictional demo data)

#include "test_framework.h"
#include "test_helpers.h"

#include <string>
#include <vector>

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

std::vector<PatientQueueEntry> demoPatients() {
  // A arrives first, E arrives last. A..E are in arrival order 1..5.
  return {
      makeEntry("A", 1, 1, /*departmentId=*/1, 1),  // Routine
      makeEntry("B", 3, 2, 1, 2),                  // Moderate
      makeEntry("C", 5, 3, 1, 3),                  // Critical
      makeEntry("D", 3, 4, 1, 4),                  // Moderate
      makeEntry("E", 4, 5, 1, 5),                  // High
  };
}

}  // namespace

TEST_CASE(demo_scenario_required_service_order_C_E_B_D_A) {
  MaxHeap heap;
  for (const PatientQueueEntry& entry : demoPatients()) {
    CHECK(heap.insert(entry));
    CHECK(heap.validate());
  }

  // Non-destructive view first.
  CHECK_EQ(orderedIds(heap), std::string("C,E,B,D,A"));
  CHECK_EQ(heap.size(), std::size_t{5});

  // Actual service order through extractMax.
  std::vector<std::string> served;
  std::vector<int> servedPriorities;
  while (!heap.isEmpty()) {
    const PatientQueueEntry entry = heap.extractMax();
    served.push_back(entry.queueEntryId());
    servedPriorities.push_back(entry.priorityLevel());
    CHECK(heap.validate());
  }
  CHECK_EQ(joinIds(served), std::string("C,E,B,D,A"));
  // Priorities are non-increasing: 5, 4, 3, 3, 1. B before D because both are
  // Moderate (3) and B arrived earlier (arrival sequence 2 < 4): FIFO tie-break.
  CHECK_EQ(servedPriorities.size(), std::size_t{5});
  CHECK_EQ(servedPriorities[0], 5);
  CHECK_EQ(servedPriorities[1], 4);
  CHECK_EQ(servedPriorities[2], 3);
  CHECK_EQ(servedPriorities[3], 3);
  CHECK_EQ(servedPriorities[4], 1);
}

TEST_CASE(escalation_scenario_priority_increase_moves_patient_to_root) {
  MaxHeap heap;
  for (const PatientQueueEntry& entry : demoPatients()) heap.insert(entry);
  CHECK_EQ(orderedIds(heap), std::string("C,E,B,D,A"));
  // A is a leaf: last in arrival order and priority 1.
  const std::size_t positionBefore = heap.indexOf("A");
  CHECK(positionBefore > 0);
  CHECK_EQ(heap.peek().queueEntryId(), std::string("C"));

  // Escalate A from Routine (1) to Critical (5).
  OperationTrace trace;
  const bool raised = heap.updatePriority("A", 5, &trace);
  CHECK(raised);
  CHECK(heap.validate());

  // A(priority 5, arrival 1) and C(priority 5, arrival 3): A wins by FIFO.
  CHECK_EQ(heap.indexOf("A"), std::size_t{0});
  CHECK_EQ(heap.peek().queueEntryId(), std::string("A"));
  CHECK_EQ(orderedIds(heap), std::string("A,C,E,B,D"));
  CHECK(traceHas(trace, "update_priority"));
  CHECK(traceHas(trace, "heapify_up"));
  CHECK(traceHas(trace, "swap"));

  // Index map is consistent for every remaining patient.
  CHECK_EQ(heap.indexOf("C"), std::size_t{1});
  CHECK_EQ(heap.indexOf("B"), std::size_t{2});
  CHECK_EQ(heap.indexOf("E"), std::size_t{3});
  CHECK_EQ(heap.indexOf("D"), std::size_t{4});
  CHECK_EQ(heap.size(), std::size_t{5});

  // Escalate D from Moderate (3) to High (4): D(4, arrival 4) passes E(4, arrival 5).
  CHECK(heap.updatePriority("D", 4));
  CHECK(heap.validate());
  CHECK_EQ(orderedIds(heap), std::string("A,C,D,E,B"));

  // De-escalate A back to Routine (1): A drops to the end of the service order.
  const bool raisedAgain = heap.updatePriority("A", 1);
  CHECK(!raisedAgain);
  CHECK(heap.validate());
  CHECK_EQ(orderedIds(heap), std::string("C,D,E,B,A"));
  CHECK(heap.indexOf("A") > heap.indexOf("C"));
}

TEST_CASE(escalation_does_not_skip_same_priority_earlier_arrival) {
  MaxHeap heap;
  heap.insert(makeEntry("old-critical", 5, 10, 1, 1));
  heap.insert(makeEntry("routine-a", 1, 20, 1, 2));
  heap.insert(makeEntry("routine-b", 1, 30, 1, 3));

  // routine-b is escalated to Critical, but old-critical arrived earlier.
  CHECK(heap.updatePriority("routine-b", 5));
  CHECK(heap.validate());
  CHECK_EQ(orderedIds(heap), std::string("old-critical,routine-b,routine-a"));
  // routine-b stays below old-critical (same priority, larger arrival sequence).
  CHECK_EQ(heap.indexOf("routine-b"), std::size_t{2});
}

TEST_CASE(seed_queue_replay_cardiology_emergency_demo) {
  // Fictional Cardiology WAITING entries from the Phase 1 seed (today's date in
  // the seed was 2026-12-28). Token 006 arrives last, checked in at 09:20, and
  // is escalated to Critical (5) for the emergency escalation demonstration.
  const std::string prefix = "CARD-20261228-";
  MaxHeap heap;
  heap.insert(makeEntry(prefix + "002", 4, 47, 1, 2));  // High, 08:55
  heap.insert(makeEntry(prefix + "003", 3, 48, 1, 3));  // Moderate, 09:00
  heap.insert(makeEntry(prefix + "004", 1, 49, 1, 4));  // Routine, 09:05
  heap.insert(makeEntry(prefix + "005", 2, 50, 1, 5));  // Low, 09:10
  heap.insert(makeEntry(prefix + "006", 5, 52, 1, 6));  // Critical, 09:20 (arrived last)
  CHECK(heap.validate());

  CHECK_EQ(orderedIds(heap), std::string(prefix + "006," + prefix + "002," + prefix + "003," +
                                             prefix + "005," + prefix + "004"));
  CHECK_EQ(heap.peek().queueEntryId(), prefix + "006");
  CHECK_EQ(heap.peek().priorityLevel(), 5);
  CHECK_EQ(std::string(PatientQueueEntry::priorityName(heap.peek().priorityLevel())), std::string("Critical"));
  CHECK_EQ(heap.peek().arrivalSequence(), 52LL);
  CHECK_EQ(heap.getHeapArray()[0].queueEntryId(), prefix + "006");
}
