#!/usr/bin/env bash
set -euo pipefail

# 从仓库根目录打包一份可直接加载的 Chrome 扩展。
# 打包内容只有公开框架代码与示例配置，不包含真实店铺配置（merchant-config.json 由 .gitignore 排除）。
PLUGIN_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUTPUT_ROOT="$PLUGIN_ROOT/dist"
VERSION="$(node -p "require(process.argv[1]).version" "$PLUGIN_ROOT/manifest.json")"
PACKAGE_NAME="douyin-customer-service-chrome-$VERSION"
PACKAGE_DIR="$OUTPUT_ROOT/$PACKAGE_NAME"
ZIP_PATH="$OUTPUT_ROOT/$PACKAGE_NAME.zip"

if [[ -e "$PACKAGE_DIR" || -e "$ZIP_PATH" ]]; then
  echo "Version package already exists; bump version or choose a new output." >&2
  exit 1
fi

mkdir -p "$PACKAGE_DIR/assets"
cp "$PLUGIN_ROOT/manifest.json" "$PACKAGE_DIR/manifest.json"
cp "$PLUGIN_ROOT/content.js" "$PACKAGE_DIR/content.js"
cp -R "$PLUGIN_ROOT/core" "$PACKAGE_DIR/core"
cp "$PLUGIN_ROOT/popup.html" "$PACKAGE_DIR/popup.html"
cp "$PLUGIN_ROOT/brain.html" "$PACKAGE_DIR/brain.html"
cp "$PLUGIN_ROOT/brain-page.js" "$PACKAGE_DIR/brain-page.js"
cp "$PLUGIN_ROOT/shopping-page.js" "$PACKAGE_DIR/shopping-page.js"
cp "$PLUGIN_ROOT/brain-worker.js" "$PACKAGE_DIR/brain-worker.js"
cp "$PLUGIN_ROOT/assets/product-catalog.psv" "$PACKAGE_DIR/assets/product-catalog.psv"
cp "$PLUGIN_ROOT/assets/merchant-config.example.json" "$PACKAGE_DIR/assets/merchant-config.example.json"
cp "$PLUGIN_ROOT/README.md" "$PACKAGE_DIR/README.md"
cp "$PLUGIN_ROOT/PRIVACY.md" "$PACKAGE_DIR/PRIVACY.md"

(cd "$OUTPUT_ROOT" && zip -qr "$(basename "$ZIP_PATH")" "$PACKAGE_NAME")

echo "$ZIP_PATH"
