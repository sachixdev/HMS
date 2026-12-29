// Tests for DepartmentQueueManager: isolation, dynamic departments, rebuild, reset, stats.

#include "test_framework.h"
#include "test_helpers.h"

#include <string>
#include <vector>

using mediqueue::DepartmentQueueManager;
using mediqueue::DepartmentStats;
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

const DepartmentStats* findStats(const std::vector<DepartmentStats>& stats, int departmentId) {
  for (const DepartmentStats& s : stats) {
    if (s.departmentId == departmentId) return &s;
  }
  return nullptr;
}

}  // namespace

TEST_CASE(departments_are_isolated) {
  DepartmentQueueManager manager;
  manager.insert(1, makeEntry("A", 5, 1, 1, 1));
  manager.insert(1, makeEntry("B", 1, 2, 1, 2));
  manager.insert(2, makeEntry("C", 3, 3, 2, 1));
  manager.insert(2, makeEntry("D", 2, 4, 2, 2));
  manager.insert(3, makeEntry("E", 4, 5, 3, 1));

  CHECK_EQ(manager.peek(1).queueEntryId(), std::string("A"));
  CHECK_EQ(manager.peek(2).queueEntryId(), std::string("C"));
  CHECK_EQ(manager.peek(3).queueEntryId(), std::string("E"));
  CHECK_EQ(manager.sizeOf(1), std::size_t{2});
  CHECK_EQ(manager.sizeOf(2), std::size_t{2});
  CHECK_EQ(manager.totalEntries(), std::size_t{5});

  // Extracting from department 1 must not touch department 2 or 3.
  CHECK_EQ(manager.extractMax(1).queueEntryId(), std::string("A"));
  CHECK_EQ(manager.sizeOf(1), std::size_t{1});
  CHECK_EQ(manager.sizeOf(2), std::size_t{2});
  CHECK_EQ(manager.peek(2).queueEntryId(), std::string("C"));
  CHECK_EQ(manager.peek(3).queueEntryId(), std::string("E"));

  // An ID is only visible inside its own department.
  CHECK(!manager.contains(1, "C"));
  CHECK(manager.contains(2, "C"));
  CHECK(manager.indexOf(1, "C") == MaxHeap::npos);
  CHECK_EQ(manager.indexOf(2, "C"), std::size_t{0});
  CHECK_THROWS_CODE(manager.removeById(1, "C"), "ENTRY_NOT_FOUND");
  CHECK_THROWS_CODE(manager.updatePriority(1, "C", 5), "ENTRY_NOT_FOUND");
  CHECK_EQ(manager.sizeOf(2), std::size_t{2});

  // Updating department 2 leaves department 1 and 3 alone.
  manager.updatePriority(2, "D", 5);
  CHECK_EQ(manager.peek(2).queueEntryId(), std::string("D"));
  CHECK_EQ(manager.peek(1).queueEntryId(), std::string("B"));
  CHECK_EQ(manager.peek(3).queueEntryId(), std::string("E"));

  CHECK(manager.validateAll());
}

TEST_CASE(six_named_departments_and_dynamic_departments) {
  DepartmentQueueManager manager;
  // 1 General Medicine, 2 Cardiology, 3 Orthopedics, 4 Pediatrics, 5 Neurology, 6 Emergency
  for (int departmentId = 1; departmentId <= 6; ++departmentId) {
    manager.insert(departmentId, makeEntry("D" + std::to_string(departmentId), departmentId % 5 + 1,
                                           10 + departmentId, departmentId, 1));
  }
  // Additional departments work without configuration.
  manager.insert(7, makeEntry("extra-7", 2, 1, 7, 1));
  manager.insert(42, makeEntry("extra-42", 5, 2, 42, 1));
  manager.insert(42, makeEntry("extra-42b", 3, 3, 42, 2));

  const std::vector<int> ids = manager.departmentIds();
  CHECK_EQ(ids.size(), std::size_t{8});
  CHECK_EQ(ids.front(), 1);
  CHECK_EQ(ids.back(), 42);
  CHECK_EQ(manager.sizeOf(42), std::size_t{2});
  CHECK_EQ(manager.peek(42).queueEntryId(), std::string("extra-42"));
  CHECK_EQ(manager.totalEntries(), std::size_t{9});
  CHECK(manager.validateAll());
}

TEST_CASE(invalid_department_ids_are_rejected) {
  DepartmentQueueManager manager;
  CHECK(!DepartmentQueueManager::isValidDepartmentId(0));
  CHECK(!DepartmentQueueManager::isValidDepartmentId(-3));
  CHECK(DepartmentQueueManager::isValidDepartmentId(1));

  CHECK_THROWS_CODE(manager.insert(0, makeEntry("A", 3, 1, 1, 1)), "INVALID_DEPARTMENT");
  CHECK_THROWS_CODE(manager.insert(-1, makeEntry("A", 3, 1, 1, 1)), "INVALID_DEPARTMENT");
  CHECK_THROWS_CODE(manager.peek(0), "INVALID_DEPARTMENT");
  CHECK_THROWS_CODE(manager.peek(-5), "INVALID_DEPARTMENT");
  CHECK_THROWS_CODE(manager.extractMax(0), "INVALID_DEPARTMENT");
  CHECK_THROWS_CODE(manager.updatePriority(0, "A", 3), "INVALID_DEPARTMENT");
  CHECK_THROWS_CODE(manager.removeById(0, "A"), "INVALID_DEPARTMENT");
  CHECK_THROWS_CODE(manager.rebuild(0, {}), "INVALID_DEPARTMENT");
  CHECK_THROWS_CODE(manager.reset(0), "INVALID_DEPARTMENT");

  CHECK(!manager.contains(0, "A"));
  CHECK(manager.findHeap(0) == nullptr);
  CHECK_EQ(manager.sizeOf(0), std::size_t{0});
  CHECK_EQ(manager.totalEntries(), std::size_t{0});
  CHECK(manager.validateAll());
}

TEST_CASE(empty_or_unknown_department_operations) {
  DepartmentQueueManager manager;
  CHECK_THROWS_CODE(manager.peek(9), "QUEUE_EMPTY");
  CHECK_THROWS_CODE(manager.extractMax(9), "QUEUE_EMPTY");
  CHECK(!manager.contains(9, "A"));
  // Unknown departments are valid targets for insert but have no entries yet.
  CHECK(manager.findHeap(9) == nullptr);
  CHECK_EQ(manager.reset(9), std::size_t{0});
  CHECK(manager.validateAll());

  // A registered department that becomes empty behaves the same way.
  manager.insert(1, makeEntry("A", 3, 1, 1, 1));
  CHECK_EQ(manager.extractMax(1).queueEntryId(), std::string("A"));
  CHECK_THROWS_CODE(manager.peek(1), "QUEUE_EMPTY");
  CHECK_THROWS_CODE(manager.extractMax(1), "QUEUE_EMPTY");
  CHECK(manager.findHeap(1) != nullptr);
  CHECK_EQ(manager.sizeOf(1), std::size_t{0});
}

TEST_CASE(entry_department_must_match_target_department) {
  DepartmentQueueManager manager;
  PatientQueueEntry foreign = makeEntry("FOREIGN", 3, 1, 2, 1);  // belongs to department 2
  CHECK_THROWS_CODE(manager.insert(1, foreign), "DEPARTMENT_MISMATCH");
  CHECK_EQ(manager.sizeOf(1), std::size_t{0});
  CHECK_EQ(manager.sizeOf(2), std::size_t{0});
  CHECK(manager.departmentIds().empty());
}

TEST_CASE(rebuild_loads_persisted_queue) {
  DepartmentQueueManager manager;
  manager.insert(4, makeEntry("OLD", 5, 1, 4, 1));

  std::vector<PatientQueueEntry> persisted = {
      makeEntry("X", 1, 11, 4, 1),
      makeEntry("Y", 4, 12, 4, 2),
      makeEntry("Z", 2, 13, 4, 3),
  };
  OperationTrace trace;
  manager.rebuild(4, persisted, &trace);

  CHECK(manager.validateAll());
  CHECK_EQ(manager.sizeOf(4), std::size_t{3});
  CHECK(!manager.contains(4, "OLD"));
  CHECK_EQ(manager.peek(4).queueEntryId(), std::string("Y"));
  CHECK_EQ(orderedIds(*manager.findHeap(4)), std::string("Y,Z,X"));
  CHECK(traceHas(trace, "build_start"));
  CHECK(traceHas(trace, "build_done"));
  CHECK(traceHas(trace, "heapify_down"));

  // Rebuild with an empty list clears the department.
  manager.rebuild(4, {});
  CHECK_EQ(manager.sizeOf(4), std::size_t{0});
  CHECK_THROWS_CODE(manager.peek(4), "QUEUE_EMPTY");
  CHECK(manager.validateAll());
}

TEST_CASE(rebuild_rejects_bad_input_and_keeps_previous_heap) {
  DepartmentQueueManager manager;
  manager.insert(1, makeEntry("KEEP", 3, 1, 1, 1));

  std::vector<PatientQueueEntry> wrongDepartment = {
      makeEntry("OK", 2, 2, 1, 2),
      makeEntry("FOREIGN", 3, 3, 2, 1),
  };
  CHECK_THROWS_CODE(manager.rebuild(1, wrongDepartment), "DEPARTMENT_MISMATCH");
  CHECK_EQ(manager.sizeOf(1), std::size_t{1});
  CHECK_EQ(manager.peek(1).queueEntryId(), std::string("KEEP"));

  std::vector<PatientQueueEntry> duplicates = {
      makeEntry("DUP", 2, 2, 1, 2),
      makeEntry("DUP", 3, 3, 1, 3),
  };
  CHECK_THROWS_CODE(manager.rebuild(1, duplicates), "DUPLICATE_ENTRY");
  CHECK_EQ(manager.sizeOf(1), std::size_t{1});
  CHECK_EQ(manager.peek(1).queueEntryId(), std::string("KEEP"));
  CHECK(manager.validateAll());
}

TEST_CASE(reset_department_and_reset_all) {
  DepartmentQueueManager manager;
  manager.insert(1, makeEntry("A", 2, 1, 1, 1));
  manager.insert(1, makeEntry("B", 4, 2, 1, 2));
  manager.insert(2, makeEntry("C", 5, 3, 2, 1));
  manager.insert(3, makeEntry("D", 1, 4, 3, 1));

  CHECK_EQ(manager.reset(1), std::size_t{2});
  CHECK_EQ(manager.sizeOf(1), std::size_t{0});
  CHECK_EQ(manager.sizeOf(2), std::size_t{1});
  CHECK_EQ(manager.peek(2).queueEntryId(), std::string("C"));
  CHECK(manager.findHeap(1) != nullptr);  // still registered, just empty

  CHECK_EQ(manager.resetAll(), std::size_t{2});
  CHECK_EQ(manager.totalEntries(), std::size_t{0});
  CHECK_EQ(manager.resetAll(), std::size_t{0});
  CHECK_EQ(manager.departmentIds().size(), std::size_t{3});
  CHECK(manager.validateAll());
}

TEST_CASE(update_priority_result_fields) {
  DepartmentQueueManager manager;
  manager.insert(1, makeEntry("A", 1, 1, 1, 1));
  manager.insert(1, makeEntry("B", 4, 2, 1, 2));
  manager.insert(1, makeEntry("C", 3, 3, 1, 3));

  OperationTrace trace;
  const auto result = manager.updatePriority(1, "A", 5, &trace);
  CHECK(result.movedUp);
  CHECK_EQ(result.previousPriority, 1);
  CHECK_EQ(result.entry.priorityLevel(), 5);
  CHECK_EQ(result.entry.queueEntryId(), std::string("A"));
  CHECK_EQ(result.position, std::size_t{0});
  CHECK_EQ(result.previousPosition, std::size_t{1});  // A sat at index 1 before the escalation
  CHECK_EQ(result.heapSize, std::size_t{3});
  CHECK_EQ(manager.peek(1).queueEntryId(), std::string("A"));
  CHECK(traceHas(trace, "update_priority"));
  CHECK(manager.validateAll());

  const auto lowered = manager.updatePriority(1, "A", 1);
  CHECK(!lowered.movedUp);
  CHECK_EQ(lowered.previousPriority, 5);
  CHECK_EQ(lowered.entry.priorityLevel(), 1);
  CHECK_EQ(manager.peek(1).queueEntryId(), std::string("B"));
  CHECK_EQ(orderedIds(*manager.findHeap(1)), std::string("B,C,A"));
  CHECK(manager.validateAll());
}

TEST_CASE(stats_reflect_sizes_tops_and_validity) {
  DepartmentQueueManager manager;
  manager.insert(2, makeEntry("CARD-1", 5, 1, 2, 1));
  manager.insert(2, makeEntry("CARD-2", 2, 2, 2, 2));
  manager.insert(6, makeEntry("EMER-1", 4, 3, 6, 1));

  const std::vector<DepartmentStats> stats = manager.stats();
  CHECK_EQ(stats.size(), std::size_t{2});
  const DepartmentStats* card = findStats(stats, 2);
  const DepartmentStats* emer = findStats(stats, 6);
  CHECK(card != nullptr);
  CHECK(emer != nullptr);
  if (card != nullptr) {
    CHECK_EQ(card->size, std::size_t{2});
    CHECK(card->hasTop);
    CHECK_EQ(card->top.queueEntryId(), std::string("CARD-1"));
    CHECK(card->valid);
  }
  if (emer != nullptr) {
    CHECK_EQ(emer->size, std::size_t{1});
    CHECK(emer->hasTop);
    CHECK_EQ(emer->top.queueEntryId(), std::string("EMER-1"));
    CHECK(emer->valid);
  }

  // Empty registered department: size 0 and no top entry.
  manager.reset(6);
  const std::vector<DepartmentStats> afterReset = manager.stats();
  const DepartmentStats* emerAfter = findStats(afterReset, 6);
  CHECK(emerAfter != nullptr);
  if (emerAfter != nullptr) {
    CHECK_EQ(emerAfter->size, std::size_t{0});
    CHECK(!emerAfter->hasTop);
    CHECK(emerAfter->valid);
  }
  CHECK(manager.validateAll());
}
