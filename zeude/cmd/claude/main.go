// Package main provides the Zeude shim for claude CLI.
// This minimal wrapper injects telemetry environment variables,
// syncs MCP configuration, and executes the real claude binary.
package main

import (
	"fmt"
	"os"
	"syscall"

	"github.com/zeude/zeude/internal/autoupdate"
	"github.com/zeude/zeude/internal/config"
	"github.com/zeude/zeude/internal/mcpconfig"
	"github.com/zeude/zeude/internal/resolver"
)

func main() {
	// 1. Check for updates (fail-open, runs in background concept but blocking for simplicity)
	autoupdate.Check()

	// 2. Find real claude binary
	realClaude, err := resolver.FindRealBinary()
	if err != nil {
		fmt.Fprintf(os.Stderr, "zeude: %v\n", err)
		os.Exit(1)
	}

	// 3. Sync MCP configuration from dashboard (fail-open)
	mcpconfig.Sync()

	// 4. Inject telemetry environment variables (only if not already set)
	injectTelemetryEnv()

	// 5. Exec real claude (replaces this process - no PTY needed!)
	// This is fail-open: if syscall.Exec fails, we exit with error
	err = syscall.Exec(realClaude, os.Args, os.Environ())
	if err != nil {
		// syscall.Exec only returns on error
		fmt.Fprintf(os.Stderr, "zeude: failed to exec claude: %v\n", err)
		os.Exit(1)
	}
}

// injectTelemetryEnv sets OTel environment variables for Claude's native telemetry.
// Uses fail-open principle: only sets vars if not already configured.
func injectTelemetryEnv() {
	// Enable Claude Code telemetry
	setEnvIfEmpty("CLAUDE_CODE_ENABLE_TELEMETRY", "1")

	// Configure OTel exporter endpoint (using shared config package)
	endpoint := config.GetCollectorEndpoint(config.DefaultCollectorEndpoint)
	setEnvIfEmpty("OTEL_EXPORTER_OTLP_ENDPOINT", endpoint)

	// Configure OTel protocol and exporters
	// Use http/protobuf instead of grpc for better compatibility
	setEnvIfEmpty("OTEL_EXPORTER_OTLP_PROTOCOL", "http/protobuf")
	setEnvIfEmpty("OTEL_METRICS_EXPORTER", "otlp")
	setEnvIfEmpty("OTEL_LOGS_EXPORTER", "otlp")
	setEnvIfEmpty("OTEL_TRACES_EXPORTER", "otlp")
}

// setEnvIfEmpty sets an environment variable only if it's not already set.
// This allows users to override Zeude defaults.
func setEnvIfEmpty(key, value string) {
	if os.Getenv(key) == "" {
		os.Setenv(key, value)
	}
}
