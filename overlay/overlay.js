// 맥 화면 위에 테두리 없이 사진·영상을 띄운다. 맥 기본 기능(osascript)만 써서 따로 설치할 것이 없다.
// 실행: osascript -l JavaScript overlay.js 8765
//   끌기: 위치 이동 / 휠·핀치: 크기 조절 / 더블클릭: 원래 크기 / 오른쪽 클릭: 메뉴(크기 조절 창·다음 장·끄기 등)
ObjC.import('Cocoa');
ObjC.import('WebKit');

const DEFAULT_W = 240, DEFAULT_H = 460;
var app, win, web, controller, menu, topItem;   // 계속 붙잡아 둬야 사라지지 않음

var sizeSlider, sizeLabel;

// ===== 숨기기 / 다시 보이기 =====
// 숨기면 화면에서만 사라지고 프로그램은 계속 돈다. 「사진 띄우기」 앱(Dock)을 누르면 다시 보인다.
// 앱과는 overlay 폴더의 작은 파일로 신호를 주고받는다: .request(show/hide) → 이 창, .state ← 지금 상태
var stateDir = '', shown = true;
function writeFile(name, text) {
  if (!stateDir) return;
  $.NSString.stringWithString(text).writeToFileAtomicallyEncodingError(stateDir + '/' + name, true, 4, null);
}
function setShown(on) {
  shown = on;
  if (on) win.orderFrontRegardless;
  else { win.orderOut(null); if (sizePanel) sizePanel.orderOut(null); }
  writeFile('.state', on ? 'shown' : 'hidden');
}
function checkRequest() {
  if (!stateDir) return;
  const path = stateDir + '/.request';
  const fm = $.NSFileManager.defaultManager;
  if (!fm.fileExistsAtPath(path)) return;
  const req = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(path, 4, null)) || '';
  fm.removeItemAtPathError(path, null);
  if (req.indexOf('show') === 0) setShown(true);
  else if (req.indexOf('hide') === 0) setShown(false);
}
const MIN_PCT = 20, MAX_PCT = 400;   // 크기 조절 범위(기본 크기 대비 %)

// 창 너비를 정하면 비율은 그대로 두고 가운데를 기준으로 크기를 바꾼다
function setWidth(targetW, fromSlider) {
  const f = win.frame;
  const vis = (win.screen.isNil() ? $.NSScreen.mainScreen : win.screen).visibleFrame;
  const ratio = f.size.height / f.size.width;
  const maxW = Math.min(vis.size.width, vis.size.height / ratio, DEFAULT_W * MAX_PCT / 100);
  const w = Math.min(Math.max(targetW, DEFAULT_W * MIN_PCT / 100), maxW);
  const h = w * ratio;
  const cx = f.origin.x + f.size.width / 2, cy = f.origin.y + f.size.height / 2;
  win.setFrameDisplay($.NSMakeRect(cx - w / 2, cy - h / 2, w, h), true);
  updateSizeUI(fromSlider);
}

function currentPct() { return Math.round(win.frame.size.width / DEFAULT_W * 100); }

function updateSizeUI(fromSlider) {
  if (!sizeLabel) return;
  const pct = currentPct();
  sizeLabel.stringValue = '크기 ' + pct + '%';
  if (!fromSlider) placeKnob(pct);
}

// 크기 조절 창: 막대를 끌어서 %로 자유롭게 조절
var sizePanel;
// 직접 만든 크기 막대: 누르거나 끌면 그 위치의 %로 바로 바뀐다
var barFill, barKnob;
const BAR_W = 252, BAR_PAD = 10;
function pctFromX(x) {
  const t = Math.min(Math.max((x - BAR_PAD) / (BAR_W - BAR_PAD * 2), 0), 1);
  return MIN_PCT + t * (MAX_PCT - MIN_PCT);
}
function xFromPct(pct) {
  const t = (Math.min(Math.max(pct, MIN_PCT), MAX_PCT) - MIN_PCT) / (MAX_PCT - MIN_PCT);
  return BAR_PAD + t * (BAR_W - BAR_PAD * 2);
}
function placeKnob(pct) {
  if (!barKnob) return;
  const x = xFromPct(pct);
  barFill.frame = $.NSMakeRect(BAR_PAD, 10, Math.max(x - BAR_PAD, 0), 4);
  barKnob.frame = $.NSMakeRect(x - 9, 3, 18, 18);
}
ObjC.registerSubclass({
  name: 'PSSizeBar',
  superclass: 'NSView',
  methods: {
    'acceptsFirstMouse:': { types: ['bool', ['id']], implementation: function () { return true; } },
    'mouseDownCanMoveWindow': { types: ['bool', []], implementation: function () { return false; } },
    'mouseDown:': {
      types: ['void', ['id']],
      implementation: function (ev) {
        const pt = this.convertPointFromView(ev.locationInWindow, $());
        const pct = pctFromX(pt.x);
        setWidth(DEFAULT_W * pct / 100, true);
        placeKnob(pct);
      },
    },
    'mouseDragged:': {
      types: ['void', ['id']],
      implementation: function (ev) {
        const pt = this.convertPointFromView(ev.locationInWindow, $());
        const pct = pctFromX(pt.x);
        setWidth(DEFAULT_W * pct / 100, true);
        placeKnob(pct);
      },
    },
  },
});

function layerView(rect, color, radius) {
  const v = $.NSBox.alloc.initWithFrame(rect);
  v.boxType = 4;            // 직접 색을 칠하는 상자
  v.titlePosition = 0;      // 제목 없음
  v.borderWidth = 0;
  v.fillColor = color;
  v.cornerRadius = radius;
  v.contentViewMargins = $.NSMakeSize(0, 0);
  return v;
}

function buildSizePanel() {
  // 제목줄(1) + 닫기(2) + 작은 도구창(16) + 포커스 안 뺏음(128) + 어두운 HUD(8192)
  sizePanel = $.NSPanel.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(0, 0, 280, 70), 1 | 2 | 16 | 128 | 8192, 2, false);
  sizePanel.title = '사진 크기';
  sizePanel.level = 3;
  sizePanel.floatingPanel = true;
  sizePanel.hidesOnDeactivate = false;
  sizePanel.releasedWhenClosed = false;
  sizePanel.collectionBehavior = 1 | 256;
  sizePanel.movableByWindowBackground = false;   // 막대를 끌 때 창이 따라 움직이지 않게
  const v = sizePanel.contentView;
  sizeLabel = $.NSTextField.labelWithString('크기 100%');
  sizeLabel.frame = $.NSMakeRect(16, 40, 248, 20);
  sizeLabel.font = $.NSFont.systemFontOfSize(14);
  const art = $.NSView.alloc.initWithFrame($.NSMakeRect(14, 8, BAR_W, 24));   // 막대 그림
  art.addSubview(layerView($.NSMakeRect(BAR_PAD, 10, BAR_W - BAR_PAD * 2, 4), $.NSColor.colorWithWhiteAlpha(0, 0.5), 2));
  barFill = layerView($.NSMakeRect(BAR_PAD, 10, 0, 4), $.NSColor.systemBlueColor, 2);
  barKnob = layerView($.NSMakeRect(0, 3, 18, 18), $.NSColor.whiteColor, 9);
  art.addSubview(barFill);
  art.addSubview(barKnob);
  sizeSlider = $.PSSizeBar.alloc.initWithFrame($.NSMakeRect(14, 8, BAR_W, 24));  // 마우스 받는 투명판(맨 위)
  v.addSubview(sizeLabel);
  v.addSubview(art);
  v.addSubview(sizeSlider);
}

function showSizePanel() {
  if (!sizePanel) buildSizePanel();
  updateSizeUI(false);
  // 사진 바로 아래(공간이 없으면 위)에 띄움
  const f = win.frame, p = sizePanel.frame;
  const vis = (win.screen.isNil() ? $.NSScreen.mainScreen : win.screen).visibleFrame;
  let x = f.origin.x + f.size.width / 2 - p.size.width / 2;
  let y = f.origin.y - p.size.height - 8;
  if (y < vis.origin.y) y = f.origin.y + f.size.height + 8;
  x = Math.min(Math.max(x, vis.origin.x), vis.origin.x + vis.size.width - p.size.width);
  y = Math.min(Math.max(y, vis.origin.y), vis.origin.y + vis.size.height - p.size.height);
  sizePanel.setFrameOrigin($.NSMakePoint(x, y));
  sizePanel.orderFrontRegardless;
}

function scaleWindow(factor) { setWidth(win.frame.size.width * factor); }
function resetSize() { setWidth(DEFAULT_W); }

// 웹 화면 위에 덮는 투명한 조작판: 마우스는 전부 여기서 받는다
var dragStart = null;
ObjC.registerSubclass({
  name: 'PSDragView',
  superclass: 'NSView',
  methods: {
    'acceptsFirstMouse:': { types: ['bool', ['id']], implementation: function () { return true; } },
    'mouseDown:': {
      types: ['void', ['id']],
      implementation: function (ev) {
        if (ev.clickCount === 2) { resetSize(); dragStart = null; return; }
        const m = $.NSEvent.mouseLocation, f = win.frame;
        dragStart = { mx: m.x, my: m.y, x: f.origin.x, y: f.origin.y };
      },
    },
    'mouseDragged:': {
      types: ['void', ['id']],
      implementation: function () {
        if (!dragStart) return;
        const m = $.NSEvent.mouseLocation;
        win.setFrameOrigin($.NSMakePoint(dragStart.x + m.x - dragStart.mx, dragStart.y + m.y - dragStart.my));
      },
    },
    'mouseUp:': { types: ['void', ['id']], implementation: function () { dragStart = null; } },
    'scrollWheel:': {
      types: ['void', ['id']],
      implementation: function (ev) {
        const dy = ev.hasPreciseScrollingDeltas ? ev.scrollingDeltaY * 0.004 : ev.scrollingDeltaY * 0.04;
        scaleWindow(1 + dy);
      },
    },
    'magnifyWithEvent:': {
      types: ['void', ['id']],
      implementation: function (ev) { scaleWindow(1 + ev.magnification); },
    },
  },
});

ObjC.registerSubclass({
  name: 'PSOverlayController',
  superclass: 'NSObject',
  methods: {
    'nextSlide:': { types: ['void', ['id']], implementation: function () { web.evaluateJavaScriptCompletionHandler('next()', null); } },
    'showSizePanel:': { types: ['void', ['id']], implementation: function () { showSizePanel(); } },
    'resetSize:': { types: ['void', ['id']], implementation: function () { resetSize(); } },
    'toggleTop:': {
      types: ['void', ['id']],
      implementation: function () {
        const onTop = win.level === 3;
        win.level = onTop ? 0 : 3;
        topItem.state = onTop ? 0 : 1;
      },
    },
    'quit:': { types: ['void', ['id']], implementation: function () { app.terminate(null); } },
    'hideAll:': { types: ['void', ['id']], implementation: function () { setShown(false); } },
    'tick:': { types: ['void', ['id']], implementation: function () { checkRequest(); } },
  },
});

function addItem(title, action) {
  const item = $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent(title, action, '');
  item.target = controller;
  menu.addItem(item);
  return item;
}

function run(argv) {
  const port = argv.length ? argv[0] : '8765';
  app = $.NSApplication.sharedApplication;
  app.setActivationPolicy(1);   // Dock 아이콘 없이
  stateDir = argv.length > 1 ? argv[1] : '';

  controller = $.PSOverlayController.alloc.init;
  menu = $.NSMenu.alloc.init;
  addItem('다음 장', 'nextSlide:');
  menu.addItem($.NSMenuItem.separatorItem);
  addItem('크기 조절 (%)…', 'showSizePanel:');
  addItem('원래 크기 (100%)', 'resetSize:');
  menu.addItem($.NSMenuItem.separatorItem);
  topItem = addItem('항상 위에 두기', 'toggleTop:');
  topItem.state = 1;
  menu.addItem($.NSMenuItem.separatorItem);
  addItem('숨기기 (사진 띄우기 앱을 누르면 다시 보임)', 'hideAll:');
  addItem('끄기', 'quit:');

  const screen = $.NSScreen.mainScreen.visibleFrame;
  const x = screen.origin.x + screen.size.width - DEFAULT_W - 40, y = screen.origin.y + 40;
  // 테두리 없음(0) + 크기조절(8) + 포커스 안 뺏는 패널(128)
  win = $.NSPanel.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(x, y, DEFAULT_W, DEFAULT_H), 0 | 8 | 128, 2, false);
  win.opaque = false;
  win.backgroundColor = $.NSColor.clearColor;
  win.hasShadow = false;
  win.level = 3;                         // 다른 창보다 항상 위
  win.collectionBehavior = 1 | 16 | 256; // 모든 데스크톱 공간 + 전체화면 앱 위에도
  win.hidesOnDeactivate = false;
  win.releasedWhenClosed = false;

  const config = $.WKWebViewConfiguration.alloc.init;
  config.mediaTypesRequiringUserActionForPlayback = 0;
  const box = $.NSView.alloc.initWithFrame($.NSMakeRect(0, 0, DEFAULT_W, DEFAULT_H));
  web = $.WKWebView.alloc.initWithFrameConfiguration(box.bounds, config);
  web.setValueForKey($.NSNumber.numberWithBool(false), 'drawsBackground');
  web.autoresizingMask = 2 | 16;          // 창 크기에 맞춰 늘어남
  const pad = $.PSDragView.alloc.initWithFrame(box.bounds);
  pad.autoresizingMask = 2 | 16;
  box.addSubview(web);
  pad.menu = menu;                        // 오른쪽 클릭하면 메뉴
  box.addSubview(pad);                    // 웹 화면 위에 조작판
  win.contentView = box;
  win.setFrameAutosaveName('PhotoScreenOverlay2');   // 위치·크기 기억
  scaleWindow(1);                                   // 기억된 크기가 화면보다 크면 줄임, 크기 막대 맞춤

  web.loadRequest($.NSURLRequest.requestWithURL($.NSURL.URLWithString('http://127.0.0.1:' + port + '/?overlay=1')));
  win.orderFrontRegardless;
  writeFile('.state', 'shown');
  $.NSTimer.scheduledTimerWithTimeIntervalTargetSelectorUserInfoRepeats(0.5, controller, 'tick:', null, true);
  app.run;
}
