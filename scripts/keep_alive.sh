#!/bin/bash
# Keep Memory Twin AI running forever with a STABLE ngrok Cloud Endpoint URL
# Usage: ./scripts/keep_alive.sh
#
# STABLE URL: https://deranged-applaud-sloppy.ngrok-free.dev
# This URL is a Cloud Endpoint and stays the same forever!

LOG_FILE="/tmp/memory_twin_keepalive.log"
PID_FILE="/tmp/memory_twin_keepalive.pid"
URL_FILE="/tmp/stable_url.txt"
STABLE_URL="https://deranged-applaud-sloppy.ngrok-free.dev"

# Save the stable URL
echo "$STABLE_URL" > "$URL_FILE"

echo "═══════════════════════════════════════════════════════════" | tee -a "$LOG_FILE"
echo "🛡️  Memory Twin AI - Keep Alive Watchdog Started" | tee -a "$LOG_FILE"
echo "📅 $(date)" | tee -a "$LOG_FILE"
echo "═══════════════════════════════════════════════════════════" | tee -a "$LOG_FILE"

# Save our PID
echo $$ > "$PID_FILE"

# Function to check if a service is healthy
check_service() {
    local url=$1
    local retries=${2:-2}
    local i=0
    while [ $i -lt $retries ]; do
        if curl -s -o /dev/null -w "%{http_code}" --max-time 8 "$url" 2>/dev/null | grep -q "200"; then
            return 0
        fi
        sleep 3
        i=$((i + 1))
    done
    return 1
}

# Function to start backend
start_backend() {
    echo "🔧 Starting backend..." | tee -a "$LOG_FILE"
    pkill -f "uvicorn app:app" 2>/dev/null || true
    sleep 3
    cd /workspace/projects/ai-chat/backend
    nohup python -m uvicorn app:app --host 0.0.0.0 --port 8000 --workers 1 > /tmp/backend.log 2>&1 &
    echo "   Backend PID: $!" | tee -a "$LOG_FILE"

    echo "   Waiting for backend to load models..." | tee -a "$LOG_FILE"
    for i in {1..30}; do
        if curl -s -o /dev/null -w "%{http_code}" --max-time 5 http://localhost:8000/health 2>/dev/null | grep -q "200"; then
            echo "   ✅ Backend ready after ${i}*3 seconds" | tee -a "$LOG_FILE"
            return 0
        fi
        sleep 3
    done
    echo "   ⚠️  Backend slow to start" | tee -a "$LOG_FILE"
}

# Function to start frontend
start_frontend() {
    echo "🎨 Starting frontend..." | tee -a "$LOG_FILE"
    pkill -f "vite.*3090" 2>/dev/null || true
    sleep 3
    cd /workspace/projects/ai-chat/frontend
    nohup npm run dev -- --host 0.0.0.0 --port 3090 > /tmp/frontend.log 2>&1 &
    echo "   Frontend PID: $!" | tee -a "$LOG_FILE"

    for i in {1..15}; do
        if curl -s -o /dev/null -w "%{http_code}" --max-time 5 http://localhost:3090 2>/dev/null | grep -q "200"; then
            echo "   ✅ Frontend ready after ${i}*2 seconds" | tee -a "$LOG_FILE"
            return 0
        fi
        sleep 2
    done
    echo "   ⚠️  Frontend slow to start" | tee -a "$LOG_FILE"
}

# Initial start
start_backend
start_frontend

echo "" | tee -a "$LOG_FILE"
echo "═══════════════════════════════════════════════════════════" | tee -a "$LOG_FILE"
echo "✅ All services started!" | tee -a "$LOG_FILE"
echo "📱 STABLE URL: $STABLE_URL" | tee -a "$LOG_FILE"
echo "═══════════════════════════════════════════════════════════" | tee -a "$LOG_FILE"
echo "" | tee -a "$LOG_FILE"
echo "🛡️  Watchdog: auto-restarts anything that dies" | tee -a "$LOG_FILE"
echo "📋 Logs: tail -f $LOG_FILE" | tee -a "$LOG_FILE"
echo "🛑 Stop: kill \$(cat $PID_FILE)" | tee -a "$LOG_FILE"
echo "📍 URL: cat $URL_FILE" | tee -a "$LOG_FILE"
echo "" | tee -a "$LOG_FILE"

# Infinite watchdog loop
RESTART_COUNT=0
while true; do
    sleep 30

    # Check backend
    if ! check_service "http://localhost:8000/health" 2; then
        echo "❌ [$(date +%H:%M:%S)] Backend DOWN - restarting..." | tee -a "$LOG_FILE"
        start_backend
        RESTART_COUNT=$((RESTART_COUNT + 1))
    fi

    # Check frontend
    if ! check_service "http://localhost:3090" 2; then
        echo "❌ [$(date +%H:%M:%S)] Frontend DOWN - restarting..." | tee -a "$LOG_FILE"
        start_frontend
        RESTART_COUNT=$((RESTART_COUNT + 1))
    fi

    # Check stable URL
    if ! check_service "$STABLE_URL" 2; then
        echo "❌ [$(date +%H:%M:%S)] Stable URL DOWN - checking frontend..." | tee -a "$LOG_FILE"
        # The URL depends on frontend, so restart frontend if needed
        if ! check_service "http://localhost:3090" 2; then
            start_frontend
            RESTART_COUNT=$((RESTART_COUNT + 1))
        fi
    fi

    # Heartbeat every 5 minutes
    if [ $(($(date +%s) % 300)) -lt 30 ]; then
        echo "💓 [$(date +%H:%M:%S)] All healthy (restarts: $RESTART_COUNT) URL: $STABLE_URL" | tee -a "$LOG_FILE"
    fi
done
