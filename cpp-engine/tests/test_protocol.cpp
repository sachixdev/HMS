// Tests for the NDJSON ProtocolHandler: all commands, result shapes, traces,
// heap snapshots and structured error handling.

#include "test_framework.h"

#include "mediqueue/protocol/ProtocolHandler.h"

#include <nlohmann/json.hpp>

#include <string>
#include <vector>

using mediqueue::ProtocolHandler;
using json = nlohmann::json;

namespace {

std::string request(const json& id, const std::string& command, const json& payload = json::object()) {
  json req = json::object();
  req["id"] = id;
  req["command"] = command;
  if (!payload.is_null()) req["payload"] = payload;
  return req.dump();
}

json send(ProtocolHandler& handler, const std::string& line) {
  bool exit = false;
  const auto text = handler.handleLine(line, exit);
  CHECK(text.has_value());
  if (!text.has_value()) return json::object();
  // Every response must be a single line (no raw newlines inside the JSON text).
  CHECK(text->find('\n') == std::string::npos);
  json parsed = json::parse(*text, nullptr, false);
  CHECK(!parsed.is_discarded());
  return parsed.is_discarded() ? json::object() : parsed;
}

json flatEntry(int departmentId, const std::string& id, int priority, long long arrival,
               long long tokenNumber = 1, long long patientId = 7, long long visitId = 9) {
  return json{{"departmentId", departmentId},
              {"queueEntryId", id},
              {"patientId", patientId},
              {"visitId", visitId},
              {"tokenNumber", tokenNumber},
              {"priorityLevel", priority},
              {"arrivalSequence", arrival}};
}

json entryBody(const std::string& id, int priority, long long arrival, long long tokenNumber = 1) {
  return json{{"queueEntryId", id},
              {"patientId", 7},
              {"visitId", 9},
              {"tokenNumber", tokenNumber},
              {"priorityLevel", priority},
              {"arrivalSequence", arrival}};
}

void expectSuccess(const json& response, const json& expectedId) {
  CHECK(response.value("success", false));
  CHECK(response.contains("result"));
  CHECK(!response.contains("error"));
  CHECK(response.contains("id"));
  if (response.contains("id")) CHECK_EQ(response.at("id"), expectedId);
}

void expectError(const json& response, const std::string& expectedCode) {
  CHECK(response.contains("success"));
  CHECK_EQ(response.value("success", true), false);
  CHECK(response.contains("error"));
  CHECK(!response.contains("result"));
  if (response.contains("error")) {
    CHECK_EQ(response.at("error").value("code", std::string()), expectedCode);
    CHECK(!response.at("error").value("message", std::string()).empty());
  }
}

bool traceHasAction(const json& trace, const std::string& action) {
  if (!trace.contains("steps") || !trace.at("steps").is_array()) return false;
  for (const auto& step : trace.at("steps")) {
    if (step.value("action", std::string()) == action) return true;
  }
  return false;
}

int countSuccessInserts(ProtocolHandler& handler, int departmentId, int count) {
  int ok = 0;
  for (int i = 0; i < count; ++i) {
    const std::string id = "INS-" + std::to_string(departmentId) + "-" + std::to_string(i);
    const json response =
        send(handler, request("ins-" + id, "insert", flatEntry(departmentId, id, 1 + i % 5, i + 1, i + 1)));
    if (response.value("success", false)) ++ok;
  }
  return ok;
}

}  // namespace

TEST_CASE(protocol_health_blank_lines_and_request_id_types) {
  ProtocolHandler handler;
  bool exit = false;

  // Blank lines produce no response.
  CHECK(!handler.handleLine("", exit).has_value());
  CHECK(!handler.handleLine("   \r", exit).has_value());
  CHECK(!exit);

  const auto healthText = handler.handleLine(request("h-1", "health"), exit);
  CHECK(healthText.has_value());
  CHECK(!exit);
  const json health = json::parse(*healthText);
  expectSuccess(health, json("h-1"));
  const json& result = health.at("result");
  CHECK_EQ(result.value("status", std::string()), std::string("ok"));
  CHECK_EQ(result.value("engine", std::string()), std::string("mediqueue-engine"));
  CHECK_EQ(result.value("version", std::string()), std::string("1.0.0"));
  CHECK_EQ(result.value("protocolVersion", 0), 2);
  CHECK_EQ(result.value("cppStandard", std::string()), std::string("C++17"));
  CHECK_EQ(result.value("totalEntries", -1), 0);
  CHECK(result.value("heapValid", false));
  CHECK(result.at("departments").is_array());
  CHECK(result.at("commands").size() >= 12);
  CHECK(result.at("uptimeMs").is_number_integer());

  // Numeric request IDs are echoed with the same JSON type.
  const json numeric = send(handler, R"({"id": 42, "command": "health"})");
  expectSuccess(numeric, json(42));
  CHECK(numeric.at("id").is_number_integer());
}

TEST_CASE(protocol_insert_peek_contains_and_single_entry_snapshot) {
  ProtocolHandler handler;
  const json insert = send(
      handler,
      request("req-1", "insert",
              flatEntry(1, "CARD-20261228-006", 5, 52, /*tokenNumber=*/6, /*patientId=*/6, /*visitId=*/16)));
  expectSuccess(insert, json("req-1"));
  const json& ins = insert.at("result");
  CHECK_EQ(ins.value("departmentId", 0), 1);
  CHECK_EQ(ins.value("heapSize", 0), 1);
  CHECK_EQ(ins.value("position", -1), 0);
  CHECK_EQ(ins.value("movedUp", true), false);
  CHECK_EQ(ins.at("entry").value("queueEntryId", std::string()), std::string("CARD-20261228-006"));
  CHECK_EQ(ins.at("entry").value("priorityName", std::string()), std::string("Critical"));
  CHECK(traceHasAction(ins.at("trace"), "insert"));
  CHECK(traceHasAction(ins.at("trace"), "heapify_up"));
  CHECK_EQ(ins.at("trace").value("truncated", true), false);

  const json peek = send(handler, request("req-2", "peek", {{"departmentId", 1}}));
  expectSuccess(peek, json("req-2"));
  CHECK_EQ(peek.at("result").at("entry").value("queueEntryId", std::string()), std::string("CARD-20261228-006"));
  CHECK_EQ(peek.at("result").value("heapSize", 0), 1);

  const json contains = send(handler, request("req-3", "contains", {{"departmentId", 1}, {"queueEntryId", "CARD-20261228-006"}}));
  expectSuccess(contains, json("req-3"));
  CHECK_EQ(contains.at("result").value("contains", false), true);
  CHECK_EQ(contains.at("result").value("position", -1), 0);

  const json missing = send(handler, request("req-4", "contains", {{"departmentId", 1}, {"queueEntryId", "nope"}}));
  expectSuccess(missing, json("req-4"));
  CHECK_EQ(missing.at("result").value("contains", true), false);
  CHECK(missing.at("result").at("position").is_null());

  const json snapshot = send(handler, request("req-5", "heap_snapshot", {{"departmentId", 1}}));
  expectSuccess(snapshot, json("req-5"));
  const json& snap = snapshot.at("result");
  CHECK_EQ(snap.value("size", 0), 1);
  CHECK_EQ(snap.value("valid", false), true);
  CHECK_EQ(snap.at("array").size(), std::size_t{1});
  CHECK_EQ(snap.at("array").at(0).get<std::string>(), std::string("CARD-20261228-006"));
  CHECK_EQ(snap.at("indexMap").at("CARD-20261228-006").get<int>(), 0);
  const json& node = snap.at("nodes").at(0);
  CHECK_EQ(node.value("index", -1), 0);
  CHECK_EQ(node.value("queueEntryId", std::string()), std::string("CARD-20261228-006"));
  CHECK_EQ(node.value("patientId", 0LL), 6LL);
  CHECK_EQ(node.value("visitId", 0LL), 16LL);
  CHECK_EQ(node.value("tokenNumber", 0), 6);
  CHECK_EQ(node.value("priorityLevel", 0), 5);
  CHECK_EQ(node.value("priorityName", std::string()), std::string("Critical"));
  CHECK_EQ(node.value("arrivalSequence", 0LL), 52LL);
  CHECK(node.at("parentIndex").is_null());
  CHECK(node.at("leftChildIndex").is_null());
  CHECK(node.at("rightChildIndex").is_null());
  CHECK(node.at("parentId").is_null());
  CHECK(node.at("leftChildId").is_null());
  CHECK(node.at("rightChildId").is_null());
}

TEST_CASE(protocol_snapshot_parent_child_relationships_and_index_map) {
  ProtocolHandler handler;
  const int dept = 2;
  const char* ids[] = {"A", "B", "C", "D"};
  const int priorities[] = {1, 3, 5, 3};
  const long long arrivals[] = {1, 2, 3, 4};
  for (int i = 0; i < 4; ++i) {
    const json response = send(handler, request("ins-" + std::to_string(i), "insert",
                                                flatEntry(dept, ids[i], priorities[i], arrivals[i], i + 1)));
    expectSuccess(response, json("ins-" + std::to_string(i)));
  }

  const json snapshot = send(handler, request("snap", "heap_snapshot", {{"departmentId", dept}}));
  expectSuccess(snapshot, json("snap"));
  const json& snap = snapshot.at("result");
  CHECK_EQ(snap.value("size", 0), 4);
  CHECK_EQ(snap.value("valid", false), true);
  const json& array = snap.at("array");
  const json& nodes = snap.at("nodes");
  CHECK_EQ(array.size(), std::size_t{4});
  CHECK_EQ(nodes.size(), std::size_t{4});

  // Root must be the Critical patient C.
  CHECK_EQ(array.at(0).get<std::string>(), std::string("C"));
  CHECK(nodes.at(0).at("parentIndex").is_null());
  CHECK_EQ(nodes.at(0).at("leftChildIndex").get<int>(), 1);
  CHECK_EQ(nodes.at(0).at("rightChildIndex").get<int>(), 2);
  CHECK_EQ(nodes.at(0).at("leftChildId").get<std::string>(), array.at(1).get<std::string>());
  CHECK_EQ(nodes.at(0).at("rightChildId").get<std::string>(), array.at(2).get<std::string>());

  for (std::size_t i = 0; i < nodes.size(); ++i) {
    const json& node = nodes.at(i);
    const std::string id = node.at("queueEntryId").get<std::string>();
    CHECK_EQ(node.value("index", -1), static_cast<int>(i));
    CHECK_EQ(id, array.at(i).get<std::string>());
    CHECK_EQ(snap.at("indexMap").at(id).get<int>(), static_cast<int>(i));

    if (!node.at("leftChildIndex").is_null()) {
      const int left = node.at("leftChildIndex").get<int>();
      CHECK(left > static_cast<int>(i) && left < 4);
      CHECK_EQ(nodes.at(static_cast<std::size_t>(left)).at("parentIndex").get<int>(), static_cast<int>(i));
      CHECK_EQ(nodes.at(static_cast<std::size_t>(left)).at("parentId").get<std::string>(), id);
    }
    if (!node.at("rightChildIndex").is_null()) {
      const int right = node.at("rightChildIndex").get<int>();
      CHECK(right > static_cast<int>(i) && right < 4);
      CHECK_EQ(nodes.at(static_cast<std::size_t>(right)).at("parentIndex").get<int>(), static_cast<int>(i));
      CHECK_EQ(nodes.at(static_cast<std::size_t>(right)).at("parentId").get<std::string>(), id);
    }
    if (!node.at("parentIndex").is_null()) {
      const int parentIndex = node.at("parentIndex").get<int>();
      const json& parent = nodes.at(static_cast<std::size_t>(parentIndex));
      const int parentPriority = parent.at("priorityLevel").get<int>();
      const int childPriority = node.at("priorityLevel").get<int>();
      const long long parentArrival = parent.at("arrivalSequence").get<long long>();
      const long long childArrival = node.at("arrivalSequence").get<long long>();
      const bool parentServedFirst = parentPriority > childPriority ||
                                     (parentPriority == childPriority && parentArrival < childArrival);
      CHECK(parentServedFirst);
    }
  }
}

TEST_CASE(protocol_list_ordered_and_extract) {
  ProtocolHandler handler;
  const int dept = 1;
  const char* ids[] = {"A", "B", "C", "D", "E"};
  const int priorities[] = {1, 3, 5, 3, 4};
  for (int i = 0; i < 5; ++i) {
    expectSuccess(send(handler, request("ins" + std::to_string(i), "insert",
                                        flatEntry(dept, ids[i], priorities[i], i + 1, i + 1))),
                  json("ins" + std::to_string(i)));
  }

  const json ordered = send(handler, request("ord-1", "list_ordered", {{"departmentId", dept}}));
  expectSuccess(ordered, json("ord-1"));
  CHECK_EQ(ordered.at("result").value("size", 0), 5);
  const json& list = ordered.at("result").at("ordered");
  const std::vector<std::string> expected = {"C", "E", "B", "D", "A"};
  CHECK_EQ(list.size(), expected.size());
  for (std::size_t i = 0; i < expected.size(); ++i) {
    CHECK_EQ(list.at(i).value("queueEntryId", std::string()), expected[i]);
  }
  // Non-destructive: a second call returns the same list.
  const json orderedAgain = send(handler, request("ord-2", "list_ordered", {{"departmentId", dept}}));
  CHECK_EQ(orderedAgain.at("result").at("ordered").size(), std::size_t{5});
  CHECK_EQ(orderedAgain.at("result").at("ordered").at(0).value("queueEntryId", std::string()), std::string("C"));

  const json extracted = send(handler, request("ext-1", "extract", {{"departmentId", dept}}));
  expectSuccess(extracted, json("ext-1"));
  CHECK_EQ(extracted.at("result").at("entry").value("queueEntryId", std::string()), std::string("C"));
  CHECK_EQ(extracted.at("result").value("heapSize", 0), 4);
  CHECK(traceHasAction(extracted.at("result").at("trace"), "remove"));
  CHECK(traceHasAction(extracted.at("result").at("trace"), "heapify_down"));

  const json afterExtract = send(handler, request("ord-3", "list_ordered", {{"departmentId", dept}}));
  CHECK_EQ(afterExtract.at("result").value("size", 0), 4);
  CHECK_EQ(afterExtract.at("result").at("ordered").at(0).value("queueEntryId", std::string()), std::string("E"));
}

TEST_CASE(protocol_update_priority_escalation_and_errors) {
  ProtocolHandler handler;
  const int dept = 3;
  const char* ids[] = {"A", "B", "C", "D", "E"};
  const int priorities[] = {1, 3, 5, 3, 4};
  for (int i = 0; i < 5; ++i) {
    expectSuccess(send(handler, request("ins" + std::to_string(i), "insert",
                                        flatEntry(dept, ids[i], priorities[i], i + 1, i + 1))),
                  json("ins" + std::to_string(i)));
  }

  const json escalate =
      send(handler, request("esc-1", "update_priority",
                            {{"departmentId", dept}, {"queueEntryId", "A"}, {"priorityLevel", 5}}));
  expectSuccess(escalate, json("esc-1"));
  const json& esc = escalate.at("result");
  CHECK_EQ(esc.value("previousPriority", 0), 1);
  CHECK_EQ(esc.value("movedUp", false), true);
  CHECK_EQ(esc.value("previousPosition", -1) > 0, true);
  CHECK_EQ(esc.value("position", -1), 0);
  CHECK_EQ(esc.value("heapSize", 0), 5);
  CHECK_EQ(esc.at("entry").value("priorityLevel", 0), 5);
  CHECK_EQ(esc.at("entry").value("priorityName", std::string()), std::string("Critical"));
  CHECK(traceHasAction(esc.at("trace"), "update_priority"));
  CHECK(traceHasAction(esc.at("trace"), "heapify_up"));
  CHECK(traceHasAction(esc.at("trace"), "swap"));

  const json peek = send(handler, request("peek-1", "peek", {{"departmentId", dept}}));
  CHECK_EQ(peek.at("result").at("entry").value("queueEntryId", std::string()), std::string("A"));

  // Escalating B (Moderate 3) to High (4) places it after A and C? A(5,1), C(5,3), then B(4,2) before E(4,5).
  const json escalateB =
      send(handler, request("esc-2", "update_priority",
                            {{"departmentId", dept}, {"queueEntryId", "B"}, {"priorityLevel", 4}}));
  expectSuccess(escalateB, json("esc-2"));
  const json ordered = send(handler, request("ord", "list_ordered", {{"departmentId", dept}}));
  const json& list = ordered.at("result").at("ordered");
  CHECK_EQ(list.at(0).value("queueEntryId", std::string()), std::string("A"));
  CHECK_EQ(list.at(1).value("queueEntryId", std::string()), std::string("C"));
  CHECK_EQ(list.at(2).value("queueEntryId", std::string()), std::string("B"));
  CHECK_EQ(list.at(3).value("queueEntryId", std::string()), std::string("E"));
  CHECK_EQ(list.at(4).value("queueEntryId", std::string()), std::string("D"));

  // De-escalation moves the entry down.
  const json lower =
      send(handler, request("esc-3", "update_priority",
                            {{"departmentId", dept}, {"queueEntryId", "A"}, {"priorityLevel", 1}}));
  expectSuccess(lower, json("esc-3"));
  CHECK_EQ(lower.at("result").value("movedUp", true), false);
  CHECK_EQ(lower.at("result").at("entry").value("priorityLevel", 0), 1);
  CHECK(traceHasAction(lower.at("result").at("trace"), "heapify_down"));

  // Same priority: no movement.
  const json same =
      send(handler, request("esc-4", "update_priority",
                            {{"departmentId", dept}, {"queueEntryId", "C"}, {"priorityLevel", 5}}));
  expectSuccess(same, json("esc-4"));
  CHECK_EQ(same.at("result").value("movedUp", true), false);
  CHECK_EQ(same.at("result").value("previousPriority", 0), 5);

  // Errors
  expectError(send(handler, request("e1", "update_priority",
                                    {{"departmentId", dept}, {"queueEntryId", "C"}, {"priorityLevel", 6}})),
              "INVALID_PRIORITY");
  expectError(send(handler, request("e2", "update_priority",
                                    {{"departmentId", dept}, {"queueEntryId", "C"}, {"priorityLevel", 0}})),
              "INVALID_PRIORITY");
  expectError(send(handler, request("e3", "update_priority",
                                    {{"departmentId", dept}, {"queueEntryId", "ghost"}, {"priorityLevel", 4}})),
              "ENTRY_NOT_FOUND");
  CHECK(handler.manager().validateAll());
}

TEST_CASE(protocol_remove_and_contains) {
  ProtocolHandler handler;
  const int dept = 5;
  expectSuccess(send(handler, request("i1", "insert", flatEntry(dept, "X", 5, 1, 1))), json("i1"));
  expectSuccess(send(handler, request("i2", "insert", flatEntry(dept, "Y", 3, 2, 2))), json("i2"));
  expectSuccess(send(handler, request("i3", "insert", flatEntry(dept, "Z", 4, 3, 3))), json("i3"));

  const json removed = send(handler, request("r1", "remove", {{"departmentId", dept}, {"queueEntryId", "Z"}}));
  expectSuccess(removed, json("r1"));
  CHECK_EQ(removed.at("result").at("removed").value("queueEntryId", std::string()), std::string("Z"));
  CHECK_EQ(removed.at("result").value("heapSize", 0), 2);
  CHECK(traceHasAction(removed.at("result").at("trace"), "remove"));

  const json contains = send(handler, request("c1", "contains", {{"departmentId", dept}, {"queueEntryId", "Z"}}));
  CHECK_EQ(contains.at("result").value("contains", true), false);
  CHECK(contains.at("result").at("position").is_null());

  expectError(send(handler, request("r2", "remove", {{"departmentId", dept}, {"queueEntryId", "Z"}})),
              "ENTRY_NOT_FOUND");
  CHECK_EQ(send(handler, request("p1", "peek", {{"departmentId", dept}}))
               .at("result").at("entry").value("queueEntryId", std::string()),
           std::string("X"));
  CHECK(handler.manager().validateAll());
}

TEST_CASE(protocol_rebuild_reset_and_stats) {
  ProtocolHandler handler;

  json entries = json::array();
  entries.push_back(entryBody("E1", 1, 1, 1));
  entries.push_back(entryBody("E2", 5, 2, 2));
  entries.push_back(entryBody("E3", 3, 3, 3));
  entries.push_back(entryBody("E4", 2, 4, 4));
  const json rebuild = send(handler, request("rb1", "rebuild", {{"departmentId", 4}, {"entries", entries}}));
  expectSuccess(rebuild, json("rb1"));
  CHECK_EQ(rebuild.at("result").value("heapSize", 0), 4);
  CHECK(traceHasAction(rebuild.at("result").at("trace"), "build_start"));
  CHECK(traceHasAction(rebuild.at("result").at("trace"), "build_done"));
  CHECK_EQ(send(handler, request("pk1", "peek", {{"departmentId", 4}}))
               .at("result").at("entry").value("queueEntryId", std::string()),
           std::string("E2"));

  // Stats show departments, sizes and tops.
  CHECK_EQ(countSuccessInserts(handler, 1, 2), 2);
  const json stats = send(handler, request("st1", "stats"));
  expectSuccess(stats, json("st1"));
  const json& st = stats.at("result");
  CHECK_EQ(st.value("totalEntries", 0), 6);
  CHECK_EQ(st.value("departmentCount", 0), 2);
  CHECK_EQ(st.value("heapValid", false), true);
  CHECK_EQ(st.at("departments").size(), std::size_t{2});
  for (const json& department : st.at("departments")) {
    CHECK(department.at("valid").get<bool>());
    CHECK(department.contains("top"));
    if (department.value("departmentId", 0) == 4) {
      CHECK_EQ(department.value("size", 0), 4);
      CHECK_EQ(department.at("top").value("queueEntryId", std::string()), std::string("E2"));
    } else {
      CHECK_EQ(department.value("departmentId", 0), 1);
      CHECK_EQ(department.value("size", 0), 2);
      CHECK_EQ(department.at("top").value("queueEntryId", std::string()), std::string("INS-1-1"));
    }
  }

  // Reset one department.
  const json reset4 = send(handler, request("rs1", "reset", {{"departmentId", 4}}));
  expectSuccess(reset4, json("rs1"));
  CHECK_EQ(reset4.at("result").value("cleared", 0), 4);
  expectError(send(handler, request("pk2", "peek", {{"departmentId", 4}})), "QUEUE_EMPTY");
  CHECK_EQ(reset4.at("result").at("departments").size(), std::size_t{2});

  // Reset everything.
  const json resetAll = send(handler, request("rs2", "reset", {{"all", true}}));
  expectSuccess(resetAll, json("rs2"));
  CHECK_EQ(resetAll.at("result").value("all", false), true);
  CHECK_EQ(resetAll.at("result").value("cleared", 0), 2);
  CHECK_EQ(send(handler, request("st2", "stats")).at("result").value("totalEntries", -1), 0);

  // Bad rebuild inputs.
  expectError(send(handler, request("rb2", "rebuild", {{"departmentId", 4}, {"entries", "not-an-array"}})),
              "VALIDATION_ERROR");
  expectError(send(handler, request("rb3", "rebuild", {{"departmentId", 4}})), "VALIDATION_ERROR");
  json foreign = json::array();
  foreign.push_back(flatEntry(1, "FOREIGN", 3, 1, 1));
  expectError(send(handler, request("rb4", "rebuild", {{"departmentId", 4}, {"entries", foreign}})),
              "DEPARTMENT_MISMATCH");
  CHECK_EQ(send(handler, request("st3", "stats")).at("result").value("totalEntries", -1), 0);
}

TEST_CASE(protocol_errors_keep_engine_alive) {
  ProtocolHandler handler;

  // 1. Malformed JSON -> INVALID_JSON with null id, engine stays usable.
  const json malformed = send(handler, "{this is not json");
  expectError(malformed, "INVALID_JSON");
  CHECK(malformed.at("id").is_null());
  const auto afterMalformed = send(handler, request("ok-1", "health"));
  expectSuccess(afterMalformed, json("ok-1"));

  // 2. Missing / invalid request id.
  const json missingId = send(handler, R"({"command": "health"})");
  expectError(missingId, "INVALID_REQUEST");
  CHECK(missingId.at("id").is_null());
  expectError(send(handler, R"({"id": null, "command": "health"})"), "INVALID_REQUEST");
  expectError(send(handler, R"({"id": 1.5, "command": "health"})"), "INVALID_REQUEST");
  expectError(send(handler, R"({"id": "", "command": "health"})"), "INVALID_REQUEST");
  expectError(send(handler, R"({"id": true, "command": "health"})"), "INVALID_REQUEST");

  // 3. Missing / invalid command.
  const json noCommand = send(handler, R"({"id": "nc"})");
  expectError(noCommand, "INVALID_REQUEST");
  CHECK_EQ(noCommand.at("id").get<std::string>(), std::string("nc"));
  expectError(send(handler, request("c1", "")), "INVALID_REQUEST");
  expectError(send(handler, R"({"id": "c2", "command": 5})"), "INVALID_REQUEST");

  // 4. Unknown command.
  const json unknown = send(handler, request("u1", "make_coffee"));
  expectError(unknown, "UNKNOWN_COMMAND");
  CHECK_EQ(unknown.at("id").get<std::string>(), std::string("u1"));

  // 5. Payload problems.
  expectError(send(handler, R"({"id": "p1", "command": "insert", "payload": [1,2,3]})"), "INVALID_REQUEST");
  expectError(send(handler, request("p2", "insert")), "VALIDATION_ERROR");  // departmentId missing
  expectError(send(handler, request("p3", "insert", {{"departmentId", 0}, {"queueEntryId", "A"}})),
              "INVALID_DEPARTMENT");
  expectError(send(handler, request("p4", "insert", flatEntry(1, "A", 9, 1))), "INVALID_PRIORITY");
  expectError(send(handler, request("p5", "insert", flatEntry(1, "A", 3, 1, 1, -5))), "VALIDATION_ERROR");
  expectError(send(handler, request("p6", "insert", json{{"departmentId", 1}, {"queueEntryId", "A"}})),
              "VALIDATION_ERROR");
  expectError(send(handler, request("p7", "insert", json{{"departmentId", 1}, {"queueEntryId", "A"},
                                                         {"patientId", 1}, {"visitId", 1},
                                                         {"tokenNumber", 1}, {"priorityLevel", "5"},
                                                         {"arrivalSequence", 1}})),
              "VALIDATION_ERROR");
  json mismatchedEntry = entryBody("A", 3, 1, 1);
  mismatchedEntry["departmentId"] = 2;  // payload targets department 1
  expectError(send(handler, request("p8", "insert", {{"departmentId", 1}, {"entry", mismatchedEntry}})),
              "DEPARTMENT_MISMATCH");

  // 6. Empty queues and duplicate entries.
  expectError(send(handler, request("q1", "peek", {{"departmentId", 6}})), "QUEUE_EMPTY");
  expectError(send(handler, request("q2", "extract", {{"departmentId", 6}})), "QUEUE_EMPTY");
  expectSuccess(send(handler, request("q3", "insert", flatEntry(6, "DUP", 4, 1))), json("q3"));
  expectError(send(handler, request("q4", "insert", flatEntry(6, "DUP", 4, 2))), "DUPLICATE_ENTRY");
  expectError(send(handler, request("q5", "remove", {{"departmentId", 6}, {"queueEntryId", "ghost"}})),
              "ENTRY_NOT_FOUND");
  expectError(send(handler, request("q6", "reset", json::object())), "VALIDATION_ERROR");
  expectError(send(handler, request("q7", "reset", {{"all", "yes"}})), "VALIDATION_ERROR");

  // 7. The engine is still healthy, responsive and unchanged by failed calls.
  const json stats = send(handler, request("final", "stats"));
  expectSuccess(stats, json("final"));
  CHECK_EQ(stats.at("result").value("totalEntries", -1), 1);
  CHECK_EQ(stats.at("result").value("heapValid", false), true);
  CHECK(handler.manager().validateAll());
}

TEST_CASE(protocol_nested_entry_and_department_isolation) {
  ProtocolHandler handler;
  const json nested = send(
      handler, request("n1", "insert",
                       {{"departmentId", 1}, {"entry", entryBody("NESTED", 5, 10, 1)}}));
  expectSuccess(nested, json("n1"));
  CHECK_EQ(nested.at("result").value("heapSize", 0), 1);

  // entry.departmentId inside the nested object must match payload.departmentId.
  json mismatched = entryBody("MISMATCH", 3, 11, 2);
  mismatched["departmentId"] = 2;
  expectError(send(handler, request("n2", "insert", {{"departmentId", 1}, {"entry", mismatched}})),
              "DEPARTMENT_MISMATCH");

  expectSuccess(send(handler, request("n3", "insert", flatEntry(2, "OTHER", 1, 1, 1))), json("n3"));
  const json extract1 = send(handler, request("n4", "extract", {{"departmentId", 1}}));
  expectSuccess(extract1, json("n4"));
  CHECK_EQ(extract1.at("result").at("entry").value("queueEntryId", std::string()), std::string("NESTED"));
  expectError(send(handler, request("n5", "peek", {{"departmentId", 1}})), "QUEUE_EMPTY");
  const json peek2 = send(handler, request("n6", "peek", {{"departmentId", 2}}));
  expectSuccess(peek2, json("n6"));
  CHECK_EQ(peek2.at("result").at("entry").value("queueEntryId", std::string()), std::string("OTHER"));
}

TEST_CASE(protocol_shutdown_sets_exit_flag) {
  ProtocolHandler handler;
  bool exit = false;
  const auto response = handler.handleLine(R"({"id": "bye", "command": "shutdown", "payload": {}})", exit);
  CHECK(response.has_value());
  CHECK(exit);
  const json parsed = json::parse(*response);
  expectSuccess(parsed, json("bye"));
  CHECK_EQ(parsed.at("result").value("shuttingDown", false), true);
}
