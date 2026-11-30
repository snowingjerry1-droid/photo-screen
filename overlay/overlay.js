// 맥 화면 위에 테두리 없이 사진·영상을 띄운다. 맥 기본 기능(osascript)만 써서 따로 설치할 것이 없다.
// 실행: osascript -l JavaScript overlay.js 8765
//   끌기: 위치 이동 / 휠·핀치: 크기 조절 / 더블클릭: 원래 크기 / 오른쪽 클릭: 메뉴(다음 장·끄기 등)
ObjC.import('Cocoa');
ObjC.import('WebKit');

const DEFAULT_W = 240, DEFAULT_H = 460;
var app, win, web, controller, menu, topItem;   // 계속 붙잡아 둬야 사라지지 않음

function scaleWindow(factor) {
  const f = win.frame;
  const vis = (win.screen.isNil() ? $.NSScreen.mainScreen : win.screen).visibleFrame;
  const ratio = f.size.height / f.size.width;
  // 화면보다 커지지 않게, 너무 작아지지 않게
  const maxW = Math.min(vis.size.width, vis.size.height / ratio);
  const w = Math.min(Math.max(f.size.width * factor, 120), maxW);
  const h = w * ratio;
  const cx = f.origin.x + f.size.width / 2, cy = f.origin.y + f.size.height / 2;
  win.setFrameDisplay($.NSMakeRect(cx - w / 2, cy - h / 2, w, h), true);
}

function resetSize() {
  const f = win.frame;
  const cx = f.origin.x + f.size.width / 2, cy = f.origin.y + f.size.height / 2;
  win.setFrameDisplayAnimate($.NSMakeRect(cx - DEFAULT_W / 2, cy - DEFAULT_H / 2, DEFAULT_W, DEFAULT_H), true, true);
}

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
    'bigger:': { types: ['void', ['id']], implementation: function () { scaleWindow(1.15); } },
    'smaller:': { types: ['void', ['id']], implementation: function () { scaleWindow(1 / 1.15); } },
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

  controller = $.PSOverlayController.alloc.init;
  menu = $.NSMenu.alloc.init;
  addItem('다음 장', 'nextSlide:');
  addItem('크게', 'bigger:');
  addItem('작게', 'smaller:');
  addItem('원래 크기', 'resetSize:');
  topItem = addItem('항상 위에 두기', 'toggleTop:');
  topItem.state = 1;
  menu.addItem($.NSMenuItem.separatorItem);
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
  scaleWindow(1);                                   // 기억된 크기가 화면보다 크면 줄임

  web.loadRequest($.NSURLRequest.requestWithURL($.NSURL.URLWithString('http://127.0.0.1:' + port + '/?overlay=1')));
  win.orderFrontRegardless;
  app.run;
}
