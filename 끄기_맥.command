#!/bin/bash
# 화면에 띄운 사진과 뒤에서 도는 프로그램을 모두 끈다.
cd "$(dirname "$0")"
pkill -f "overlay/overlay.js" 2>/dev/null
pkill -f "player.py" 2>/dev/null
echo "껐습니다. 이 창은 닫아도 됩니다."
