// MediQueue C++ scheduling engine - persistent subprocess entry point (Phase 2).
//
// Reads newline-delimited JSON requests from stdin and writes exactly one JSON
// response line per request to stdout. Diagnostics go to stderr only, so stdout
// stays a clean NDJSON protocol stream for the Node.js backend.
//
// Runs until a valid "shutdown" command or end of input (EOF).

#include <iostream>
#include <string>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

#include "mediqueue/protocol/ProtocolHandler.h"

int main() {
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);

#ifdef _WIN32
  // Binary stdio mode: lines end with "\n" only (no "\r\n" translation).
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif

  mediqueue::ProtocolHandler handler;
  std::cerr << "[" << mediqueue::ProtocolHandler::kEngineName << "] v"
            << mediqueue::ProtocolHandler::kEngineVersion
            << " ready (protocol v" << mediqueue::ProtocolHandler::kProtocolVersion
            << ", NDJSON over stdio)" << std::endl;

  bool running = true;
  std::string line;
  while (running && std::getline(std::cin, line)) {
    bool shouldExit = false;
    const std::optional<std::string> response = handler.handleLine(line, shouldExit);
    if (response.has_value()) {
      std::cout << *response << '\n' << std::flush;  // flush after every response
    }
    if (shouldExit) running = false;
  }

  return 0;
}
