#!/bin/bash
# Start Memory Twin AI with a stable, shareable URL
# Usage: ./scripts/start_stable_tunnel.sh

set -e

echo "🚀 Starting Memory Twin AI with stable tunnel..."

# Kill any existing tunnels
pkill -f "cloudflared" 2>/dev/null || true
pkill -f "lt --port" 2>/dev/null || true
sleep 2

# Check if servers are running
if ! curl -s -o /dev/null -w "%{http_code}" --max-time 3 http://localhost:8000/health | grep -q "200"; then
    echo "⚠️  Backend not running. Starting backend..."
    cd /workspace/projects/ai-chat/backend
    nohup python -m uvicorn app:app --host 0.0.0.0 --port 8000 > /tmp/backend.log 2>&1 &
    sleep 5
fi

if ! curl -s -o /dev/null -w "%{http_code}" --max-time 3 http://localhost:3090 | grep -q "200"; then
    echo "⚠️  Frontend not running. Starting frontend..."
    cd /workspace/projects/ai-chat/frontend
    nohup npm run dev -- --host 0.0.0.0 --port 3090 > /tmp/frontend.log 2>&1 &
    sleep 8
fi

# Start stable localtunnel with fixed subdomain
echo "🌐 Starting stable tunnel..."
nohup lt --port 3090 --subdomain memory-twin-ai > /tmp/lt.log 2>&1 &
sleep 5

STABLE_URL=$(grep -o "https://[^ ]*" /tmp/lt.log | head -1)

echo ""
echo "═══════════════════════════════════════════════════════════"
echo "✅ Memory Twin AI is running!"
echo ""
echo "📱 Stable Shareable URL: $STABLE_URL"
echo "🔧 Backend API:          http://localhost:8000"
echo "🎨 Frontend (local):     http://localhost:3090"
echo ""
echo "═══════════════════════════════════════════════════════════"
echo ""
echo "This URL will be the SAME every time you run this script."
echo "Share it with anyone to access your Memory Twin AI app."
