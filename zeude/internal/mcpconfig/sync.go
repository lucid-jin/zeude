// Package mcpconfig handles MCP server configuration synchronization.
// It fetches MCP configs from the Zeude dashboard and merges them into ~/.claude.json.
package mcpconfig

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	// DefaultDashboardURL is the default Zeude dashboard URL.
	DefaultDashboardURL = "https://zeude.io"
	// ConfigFetchTimeout is the maximum time to wait for config fetch.
	ConfigFetchTimeout = 2500 * time.Millisecond
	// CacheFile is the cached config file name.
	CacheFile = "config-cache.json"
	// ManagedKeysFile tracks which MCP keys are managed by Zeude.
	ManagedKeysFile = "managed-keys.json"
	// CacheTTL defines how long cached config remains valid.
	CacheTTL = 48 * time.Hour
	// MaxResponseSize limits API response to prevent DoS (1MB).
	MaxResponseSize = 1 << 20
)

// debugLog controls whether debug logging is enabled.
var debugLog = os.Getenv("ZEUDE_DEBUG") == "1"

// logDebug logs a debug message if debug logging is enabled.
func logDebug(format string, args ...interface{}) {
	if debugLog {
		log.Printf("[zeude-sync] "+format, args...)
	}
}

// logError logs an error message.
func logError(format string, args ...interface{}) {
	log.Printf("[zeude-sync] ERROR: "+format, args...)
}

// AuthError represents an authentication/authorization failure.
type AuthError struct {
	StatusCode int
	Message    string
}

func (e *AuthError) Error() string {
	return fmt.Sprintf("auth error: %d - %s", e.StatusCode, e.Message)
}

// MCPServer represents an MCP server configuration.
type MCPServer struct {
	Command string            `json:"command"`
	Args    []string          `json:"args"`
	Env     map[string]string `json:"env,omitempty"`
}

// ConfigResponse is the response from the config API.
type ConfigResponse struct {
	MCPServers    map[string]MCPServer `json:"mcpServers"`
	ConfigVersion string               `json:"configVersion"`
	ServerCount   int                  `json:"serverCount"`
}

// CachedConfig wraps ConfigResponse with cache metadata.
type CachedConfig struct {
	Config    ConfigResponse `json:"config"`
	CachedAt  time.Time      `json:"cachedAt"`
	ExpiresAt time.Time      `json:"expiresAt"`
	Version   string         `json:"version"`
}

// ManagedKeys tracks which MCP server keys are managed by Zeude.
type ManagedKeys struct {
	Keys      []string  `json:"keys"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// getHomeDir returns the user's home directory or error.
// [FIX #9] Properly handle UserHomeDir errors.
func getHomeDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("failed to get home directory: %w", err)
	}
	if home == "" {
		return "", errors.New("home directory is empty")
	}
	return home, nil
}

// getAgentKey reads the agent key from ~/.zeude/credentials.
// [FIX #6] Handle CRLF line endings.
func getAgentKey() string {
	home, err := getHomeDir()
	if err != nil {
		logDebug("failed to get home dir: %v", err)
		return ""
	}

	credPath := filepath.Join(home, ".zeude", "credentials")
	data, err := os.ReadFile(credPath)
	if err != nil {
		logDebug("failed to read credentials: %v", err)
		return ""
	}

	// Parse credentials file (format: agent_key=zd_xxx)
	// [FIX #6] Handle both LF and CRLF line endings
	content := strings.ReplaceAll(string(data), "\r\n", "\n")
	content = strings.ReplaceAll(content, "\r", "\n")
	lines := strings.Split(content, "\n")

	for _, line := range lines {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "agent_key=") {
			return strings.TrimSpace(strings.TrimPrefix(line, "agent_key="))
		}
		// Also handle "agent_key = value" format
		if strings.HasPrefix(line, "agent_key") {
			parts := strings.SplitN(line, "=", 2)
			if len(parts) == 2 {
				return strings.TrimSpace(parts[1])
			}
		}
	}

	logDebug("no agent_key found in credentials file")
	return ""
}

// getDashboardURL returns the dashboard URL from env or default.
func getDashboardURL() string {
	if url := os.Getenv("ZEUDE_DASHBOARD_URL"); url != "" {
		return strings.TrimSuffix(url, "/")
	}
	return DefaultDashboardURL
}

// fetchConfig fetches MCP config from the dashboard API.
// [FIX #7] Limits response size to prevent DoS.
func fetchConfig(agentKey string) (*ConfigResponse, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ConfigFetchTimeout)
	defer cancel()

	url := fmt.Sprintf("%s/api/config/_", getDashboardURL())

	req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
	if err != nil {
		logDebug("failed to create request: %v", err)
		return nil, err
	}

	req.Header.Set("User-Agent", "zeude-cli/1.0")
	req.Header.Set("Authorization", "Bearer "+agentKey)

	logDebug("fetching config from %s", url)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		logDebug("request failed: %v", err)
		return nil, err
	}
	defer resp.Body.Close()

	// Differentiate auth errors from other errors
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		logError("authentication failed: %d", resp.StatusCode)
		return nil, &AuthError{
			StatusCode: resp.StatusCode,
			Message:    "access denied or revoked",
		}
	}

	if resp.StatusCode != http.StatusOK {
		logDebug("unexpected status code: %d", resp.StatusCode)
		return nil, fmt.Errorf("config fetch failed: %d", resp.StatusCode)
	}

	// [FIX #7] Limit response size to prevent DoS
	limitedReader := io.LimitReader(resp.Body, MaxResponseSize)
	body, err := io.ReadAll(limitedReader)
	if err != nil {
		logDebug("failed to read response body: %v", err)
		return nil, err
	}

	var config ConfigResponse
	if err := json.Unmarshal(body, &config); err != nil {
		logDebug("failed to parse response: %v", err)
		return nil, err
	}

	logDebug("fetched %d MCP servers (version: %s)", config.ServerCount, config.ConfigVersion)
	return &config, nil
}

// getZeudePath returns the path to ~/.zeude directory.
func getZeudePath() (string, error) {
	home, err := getHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".zeude"), nil
}

// getCachePath returns the path to the config cache file.
func getCachePath() (string, error) {
	zeudePath, err := getZeudePath()
	if err != nil {
		return "", err
	}
	return filepath.Join(zeudePath, CacheFile), nil
}

// getManagedKeysPath returns the path to the managed keys file.
func getManagedKeysPath() (string, error) {
	zeudePath, err := getZeudePath()
	if err != nil {
		return "", err
	}
	return filepath.Join(zeudePath, ManagedKeysFile), nil
}

// ensureZeudeDir creates ~/.zeude directory with proper permissions.
func ensureZeudeDir() error {
	zeudePath, err := getZeudePath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(zeudePath, 0700); err != nil {
		logError("failed to create .zeude directory: %v", err)
		return err
	}
	return os.Chmod(zeudePath, 0700)
}

// loadCachedConfig loads the cached config from disk.
// [FIX #12] Removed dead configVersion parameter.
func loadCachedConfig() *ConfigResponse {
	cachePath, err := getCachePath()
	if err != nil {
		logDebug("failed to get cache path: %v", err)
		return nil
	}

	data, err := os.ReadFile(cachePath)
	if err != nil {
		logDebug("no cache file: %v", err)
		return nil
	}

	var cached CachedConfig
	if err := json.Unmarshal(data, &cached); err != nil {
		logDebug("failed to parse cache: %v", err)
		return nil
	}

	// Check if cache has expired
	if time.Now().After(cached.ExpiresAt) {
		logDebug("cache expired at %v", cached.ExpiresAt)
		return nil
	}

	logDebug("loaded cached config (expires: %v)", cached.ExpiresAt)
	return &cached.Config
}

// writeFileAtomic writes data to a file atomically using temp file + rename.
// [FIX #4] Uses 0600 permissions.
// [FIX #5] Uses os.CreateTemp for secure temp files.
// [FIX #13] Handles cross-filesystem with fallback copy.
func writeFileAtomic(targetPath string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(targetPath)

	// Create temp file in the same directory for atomic rename
	tmpFile, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return fmt.Errorf("failed to create temp file: %w", err)
	}
	tmpPath := tmpFile.Name()

	// Ensure cleanup on failure
	success := false
	defer func() {
		if !success {
			os.Remove(tmpPath)
		}
	}()

	// Write data with proper permissions
	if err := tmpFile.Chmod(perm); err != nil {
		tmpFile.Close()
		return fmt.Errorf("failed to set temp file permissions: %w", err)
	}

	if _, err := tmpFile.Write(data); err != nil {
		tmpFile.Close()
		return fmt.Errorf("failed to write temp file: %w", err)
	}

	if err := tmpFile.Sync(); err != nil {
		tmpFile.Close()
		return fmt.Errorf("failed to sync temp file: %w", err)
	}

	if err := tmpFile.Close(); err != nil {
		return fmt.Errorf("failed to close temp file: %w", err)
	}

	// Atomic rename
	if err := os.Rename(tmpPath, targetPath); err != nil {
		// [FIX #13] Fallback to copy if rename fails (cross-filesystem)
		logDebug("rename failed, trying copy: %v", err)
		if copyErr := copyFile(tmpPath, targetPath, perm); copyErr != nil {
			return fmt.Errorf("failed to rename or copy: rename=%v, copy=%v", err, copyErr)
		}
		os.Remove(tmpPath)
	}

	success = true
	return nil
}

// copyFile copies a file with specified permissions.
func copyFile(src, dst string, perm os.FileMode) error {
	srcData, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	return os.WriteFile(dst, srcData, perm)
}

// saveCachedConfig saves the config to cache with TTL.
func saveCachedConfig(config *ConfigResponse) error {
	if config == nil {
		return nil
	}

	if err := ensureZeudeDir(); err != nil {
		return err
	}

	cached := CachedConfig{
		Config:    *config,
		CachedAt:  time.Now(),
		ExpiresAt: time.Now().Add(CacheTTL),
		Version:   config.ConfigVersion,
	}

	data, err := json.MarshalIndent(cached, "", "  ")
	if err != nil {
		logError("failed to marshal cache: %v", err)
		return err
	}

	cachePath, err := getCachePath()
	if err != nil {
		return err
	}

	if err := writeFileAtomic(cachePath, data, 0600); err != nil {
		logError("failed to write cache: %v", err)
		return err
	}

	logDebug("saved cache (expires: %v)", cached.ExpiresAt)
	return nil
}

// clearCache removes the cached config (used on auth errors).
func clearCache() {
	cachePath, err := getCachePath()
	if err != nil {
		return
	}
	if err := os.Remove(cachePath); err != nil && !os.IsNotExist(err) {
		logError("failed to clear cache: %v", err)
	} else {
		logDebug("cache cleared")
	}

	managedPath, err := getManagedKeysPath()
	if err != nil {
		return
	}
	if err := os.Remove(managedPath); err != nil && !os.IsNotExist(err) {
		logError("failed to clear managed keys: %v", err)
	}
}

// loadManagedKeys loads the list of previously synced MCP keys.
func loadManagedKeys() []string {
	managedPath, err := getManagedKeysPath()
	if err != nil {
		return nil
	}

	data, err := os.ReadFile(managedPath)
	if err != nil {
		return nil
	}

	var managed ManagedKeys
	if err := json.Unmarshal(data, &managed); err != nil {
		return nil
	}

	return managed.Keys
}

// saveManagedKeys saves the list of currently synced MCP keys.
func saveManagedKeys(keys []string) error {
	if err := ensureZeudeDir(); err != nil {
		return err
	}

	managed := ManagedKeys{
		Keys:      keys,
		UpdatedAt: time.Now(),
	}

	data, err := json.MarshalIndent(managed, "", "  ")
	if err != nil {
		return err
	}

	managedPath, err := getManagedKeysPath()
	if err != nil {
		return err
	}

	return writeFileAtomic(managedPath, data, 0600)
}

// getClaudeConfigPath returns the path to ~/.claude.json.
func getClaudeConfigPath() (string, error) {
	home, err := getHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".claude.json"), nil
}

// getLockPath returns the path to the lock file.
func getLockPath() (string, error) {
	configPath, err := getClaudeConfigPath()
	if err != nil {
		return "", err
	}
	return configPath + ".lock", nil
}

// readClaudeConfig reads and parses ~/.claude.json.
// [FIX #11] Validates mcpServers type.
func readClaudeConfig() (map[string]interface{}, error) {
	configPath, err := getClaudeConfigPath()
	if err != nil {
		return nil, err
	}

	data, err := os.ReadFile(configPath)
	if err != nil {
		if os.IsNotExist(err) {
			return map[string]interface{}{}, nil
		}
		return nil, err
	}

	var config map[string]interface{}
	if err := json.Unmarshal(data, &config); err != nil {
		return nil, fmt.Errorf("invalid JSON in claude.json: %w", err)
	}

	// [FIX #11] Validate mcpServers is a map if it exists
	if mcpServers, exists := config["mcpServers"]; exists {
		if _, ok := mcpServers.(map[string]interface{}); !ok {
			logError("mcpServers is not a map, will be overwritten")
			// Don't return error, just log and continue
			// This allows recovery from corrupted state
		}
	}

	return config, nil
}

// writeClaudeConfig writes the config back to ~/.claude.json.
func writeClaudeConfig(config map[string]interface{}) error {
	data, err := json.MarshalIndent(config, "", "  ")
	if err != nil {
		return err
	}

	configPath, err := getClaudeConfigPath()
	if err != nil {
		return err
	}

	// [FIX #4] Use 0600 permissions for security
	return writeFileAtomic(configPath, data, 0600)
}

// contains checks if a string slice contains a value.
func contains(slice []string, val string) bool {
	for _, s := range slice {
		if s == val {
			return true
		}
	}
	return false
}

// mergeClaudeConfig merges server MCP configs into ~/.claude.json.
// [FIX #3] Write config first, then managed keys.
// [FIX #10] Clean up lock file after use.
func mergeClaudeConfig(serverMCPs map[string]MCPServer) error {
	// Acquire file lock
	lock, lockPath, err := acquireFileLock()
	if err != nil {
		logError("failed to acquire lock: %v", err)
		return err
	}
	// [FIX #10] Clean up lock file after use
	defer func() {
		releaseFileLock(lock)
		if lockPath != "" {
			os.Remove(lockPath)
		}
	}()

	config, err := readClaudeConfig()
	if err != nil {
		logError("failed to read claude config: %v", err)
		return err
	}

	// Get or create mcpServers section
	var existingMCPs map[string]interface{}
	if mcpServers, ok := config["mcpServers"].(map[string]interface{}); ok {
		existingMCPs = mcpServers
	} else {
		existingMCPs = map[string]interface{}{}
	}

	// Load previously managed keys
	oldManagedKeys := loadManagedKeys()
	newManagedKeys := make([]string, 0, len(serverMCPs))

	// Update or add server MCPs
	for key, server := range serverMCPs {
		mcpConfig := map[string]interface{}{
			"command": server.Command,
			"args":    server.Args,
		}
		if len(server.Env) > 0 {
			mcpConfig["env"] = server.Env
		}
		existingMCPs[key] = mcpConfig
		newManagedKeys = append(newManagedKeys, key)
	}

	// Remove servers that were previously managed but no longer exist
	removedCount := 0
	for _, oldKey := range oldManagedKeys {
		if !contains(newManagedKeys, oldKey) {
			delete(existingMCPs, oldKey)
			removedCount++
			logDebug("removed deleted server: %s", oldKey)
		}
	}

	if removedCount > 0 {
		logDebug("removed %d deleted servers", removedCount)
	}

	config["mcpServers"] = existingMCPs

	// [FIX #3] Write config FIRST, then managed keys
	if err := writeClaudeConfig(config); err != nil {
		logError("failed to write claude config: %v", err)
		return err
	}

	// Only save managed keys AFTER config write succeeds
	if err := saveManagedKeys(newManagedKeys); err != nil {
		logError("failed to save managed keys: %v", err)
		// Non-fatal: config is already written
	}

	logDebug("merged %d servers into claude.json", len(serverMCPs))
	return nil
}

// Sync fetches and merges MCP configuration.
// [FIX #1] Always call merge even with empty server list.
// [FIX #8] Use errors.As for error type checking.
// [FIX #14] Use WaitGroup to ensure goroutine completes before exit.
func Sync() {
	agentKey := getAgentKey()
	if agentKey == "" {
		logDebug("no agent key configured, skipping sync")
		return
	}

	config, err := fetchConfig(agentKey)
	if err != nil {
		// [FIX #8] Use errors.As() for wrapped errors
		var authErr *AuthError
		if errors.As(err, &authErr) {
			logError("access revoked (HTTP %d), clearing cache", authErr.StatusCode)
			clearCache()
			return
		}

		// Network error - try cached config
		logDebug("fetch failed, trying cache: %v", err)
		config = loadCachedConfig()
		if config == nil {
			logDebug("no valid cache, skipping sync")
			return
		}
		logDebug("using cached config")
	} else {
		if err := saveCachedConfig(config); err != nil {
			logError("failed to save cache: %v", err)
		}
	}

	// [FIX #1] ALWAYS call merge, even with empty server list
	// This ensures deleted servers are properly cleaned up
	if config.MCPServers == nil {
		config.MCPServers = map[string]MCPServer{}
	}

	if err := mergeClaudeConfig(config.MCPServers); err != nil {
		logError("merge failed: %v", err)
		return
	}

	logDebug("sync complete: %d servers", len(config.MCPServers))

	// Check and report installation status
	// [FIX #14] Use WaitGroup to ensure this completes before process exits
	if len(config.MCPServers) > 0 {
		var wg sync.WaitGroup
		wg.Add(1)

		go func() {
			defer wg.Done()
			installStatus := CheckInstallStatus(config.MCPServers)
			if err := ReportInstallStatus(agentKey, installStatus); err != nil {
				logDebug("failed to report install status: %v", err)
			}
		}()

		// Wait for status reporting to complete (with timeout)
		done := make(chan struct{})
		go func() {
			wg.Wait()
			close(done)
		}()

		select {
		case <-done:
			logDebug("install status reporting completed")
		case <-time.After(10 * time.Second):
			logDebug("install status reporting timed out")
		}
	}
}
