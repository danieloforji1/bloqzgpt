#!/bin/bash
# Quick script to verify images are accessible on Fly.io

APP_NAME="bloqzgpt"  # Update if your app name is different
BASE_URL="https://${APP_NAME}.fly.dev"

echo "🔍 Verifying images on Fly.io..."
echo "Base URL: ${BASE_URL}"
echo ""

images=(
  "assets/images/bloqz_logo.png"
  "assets/images/networks/ethereum.png"
  "assets/images/networks/polygon.png"
  "assets/images/networks/arbitrium.png"
  "assets/images/networks/optimism.png"
  "assets/images/networks/base.png"
  "assets/images/networks/solana.png"
)

all_ok=true
for img in "${images[@]}"; do
  url="${BASE_URL}/${img}"
  status=$(curl -s -o /dev/null -w "%{http_code}" "$url" 2>/dev/null)
  if [ "$status" -eq 200 ]; then
    size=$(curl -s -I "$url" 2>/dev/null | grep -i content-length | awk '{print $2}' | tr -d '\r')
    echo "✅ $img - OK (200) - ${size} bytes"
  else
    echo "❌ $img - FAILED ($status)"
    all_ok=false
  fi
done

echo ""
if [ "$all_ok" = true ]; then
  echo "✅ All images are accessible!"
else
  echo "❌ Some images are missing. Check deployment."
fi
