#!/bin/bash
# Zeude Uninstall Script
# Cleanly removes the claude shim and restores original behavior
set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

INSTALL_DIR="$HOME/.zeude/bin"
CONFIG_DIR="$HOME/.zeude"

echo -e "${RED}Zeude Uninstaller${NC}"
echo "======================================"

# 1. Remove shim binary
if [ -d "$INSTALL_DIR" ]; then
    echo -n "Removing shim binary... "
    rm -rf "$INSTALL_DIR"
    echo -e "${GREEN}OK${NC}"
else
    echo -e "${YELLOW}Shim binary not found (already removed?)${NC}"
fi

# 2. Remove configuration (optional - ask user)
if [ -d "$CONFIG_DIR" ]; then
    echo -n "Remove configuration directory ($CONFIG_DIR)? [y/N] "
    read -r response
    if [[ "$response" =~ ^[Yy]$ ]]; then
        rm -rf "$CONFIG_DIR"
        echo -e "${GREEN}Configuration removed${NC}"
    else
        echo -e "${YELLOW}Configuration preserved${NC}"
    fi
fi

# 3. Remove from shell config files
for SHELL_RC in "$HOME/.zshrc" "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.profile"; do
    if [ -f "$SHELL_RC" ] && grep -q "zeude" "$SHELL_RC" 2>/dev/null; then
        echo -n "Cleaning $SHELL_RC... "
        # Remove the PATH export and comment
        if [[ "$OSTYPE" == "darwin"* ]]; then
            # macOS sed requires empty string for -i
            sed -i '' '/# Zeude/d' "$SHELL_RC"
            sed -i '' '/zeude\/bin/d' "$SHELL_RC"
        else
            # Linux sed
            sed -i '/# Zeude/d' "$SHELL_RC"
            sed -i '/zeude\/bin/d' "$SHELL_RC"
        fi
        echo -e "${GREEN}OK${NC}"
    fi
done

# 4. Summary
echo ""
echo -e "${GREEN}Uninstallation complete!${NC}"
echo "======================================"
echo "The original claude command is now restored."
echo ""
echo -e "${YELLOW}Note:${NC} Restart your shell or run 'hash -r' to clear command cache."
