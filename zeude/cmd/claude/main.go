// Package main provides the Zeude shim for claude CLI.
// This minimal wrapper injects telemetry environment variables,
// syncs MCP configuration, and executes the real claude binary.
package main

import (
	"fmt"
	"os"
	"strings"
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
	// Returns user info for OTEL injection (helps Bedrock users who don't have email in telemetry)
	syncResult := mcpconfig.Sync()

	// 4. Inject telemetry environment variables (only if not already set)
	injectTelemetryEnv(syncResult)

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
// Also injects Zeude user info as OTEL resource attributes for Bedrock users
// who don't have email in their native telemetry.
func injectTelemetryEnv(syncResult mcpconfig.SyncResult) {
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

	// Inject Zeude user info as OTEL resource attributes
	// This helps identify Bedrock users who don't have email in native telemetry
	if syncResult.UserEmail != "" {
		injectResourceAttribute("zeude.user.email", syncResult.UserEmail)
	}
	if syncResult.Team != "" {
		injectResourceAttribute("zeude.team", syncResult.Team)
	}
}

// injectResourceAttribute adds a key-value pair to OTEL_RESOURCE_ATTRIBUTES.
// Appends to existing attributes if present, otherwise creates new.
func injectResourceAttribute(key, value string) {
	// Escape special characters in value (commas and equals signs)
	escapedValue := strings.ReplaceAll(value, "=", "%3D")
	escapedValue = strings.ReplaceAll(escapedValue, ",", "%2C")

	attr := key + "=" + escapedValue

	existing := os.Getenv("OTEL_RESOURCE_ATTRIBUTES")
	if existing == "" {
		os.Setenv("OTEL_RESOURCE_ATTRIBUTES", attr)
	} else {
		os.Setenv("OTEL_RESOURCE_ATTRIBUTES", existing+","+attr)
	}
}

// setEnvIfEmpty sets an environment variable only if it's not already set.
// This allows users to override Zeude defaults.
func setEnvIfEmpty(key, value string) {
	if os.Getenv(key) == "" {
		os.Setenv(key, value)
	}
}
