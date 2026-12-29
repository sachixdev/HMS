#pragma once
// Shared helpers for the engine tests.

#include "mediqueue/heap/MaxHeap.h"
#include "mediqueue/models/PatientQueueEntry.h"
#include "mediqueue/queue/DepartmentQueueManager.h"

#include <string>
#include <vector>

namespace mqtest {

// Build a queue entry with synthetic identifiers. Only scheduling fields are
// set - the engine never stores names or other sensitive details.
inline mediqueue::PatientQueueEntry makeEntry(const std::string& id, int priority, long long arrival,
                                              int departmentId = 1, long long tokenNumber = 1) {
  return mediqueue::PatientQueueEntry(id, /*patientId=*/101, /*visitId=*/202, tokenNumber,
                                      departmentId, priority, arrival);
}

inline std::vector<std::string> idsOf(
    const std::vector<mediqueue::PatientQueueEntry>& entries) {
  std::vector<std::string> ids;
  ids.reserve(entries.size());
  for (const mediqueue::PatientQueueEntry& entry : entries) ids.push_back(entry.queueEntryId());
  return ids;
}

inline std::string joinIds(const std::vector<std::string>& ids) {
  std::string out;
  for (std::size_t i = 0; i < ids.size(); ++i) {
    if (i > 0) out.push_back(',');
    out += ids[i];
  }
  return out;
}

inline std::string orderedIds(const mediqueue::MaxHeap& heap) {
  return joinIds(idsOf(heap.getOrderedQueue()));
}

}  // namespace mqtest
