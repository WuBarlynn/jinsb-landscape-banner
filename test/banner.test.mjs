import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const read = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const dir = "source/tweaks/LandscapeBanner/";
const js = read(dir + "tweak.js");
const config = JSON.parse(read(dir + "package.json"));
const SHORT = "NCNotificationShortLookView";
const PARENT = "NCNotificationViewControllerView";
const VC = SHORT + "Controller";
const SHADOW = "com.wubarlynn.landscape-banner.shadow";
const STOCK = "com.wubarlynn.landscape-banner.stock";

class Obj {
  constructor(name, methods = {}) { this.name = name; Object.assign(this, methods); }
  class() { return this.name; }
  isEqual_(value) { return this === value; }
  isKindOfClass_(name) { return this.name === name; }
  respondsToSelector_(sel) { return typeof this[sel] === "function" || typeof this[sel.replaceAll(":", "_")] === "function"; }
  call(sel, ...args) { return this[sel](...args); }
}

class View extends Obj {
  constructor(name, text = "") {
    super(name);
    this.value = text;
    this.children = [];
    this.animations = new Map();
    this.shape = new Obj("CALayer", {
      setCornerRadius_: n => this.radius = n, setBorderWidth_() {}, setBorderColor_() {},
      mask: () => this.mask, sublayers: () => this.children.map(v => v.shape),
      animationForKey_: key => this.animations.get(key),
      addAnimation_forKey_: (a, key) => this.animations.set(key, a),
      removeAnimationForKey_: key => this.animations.delete(key),
      presentationLayer: () => this.presentation || null
    });
    this.rect = [0, 0, 480, 86];
    this.mask = null;
  }
  setFrame_(f) { this.rect = [...f]; }
  initWithFrame_(f) { this.setFrame_(f); return this; }
  bounds() { return [0, 0, this.rect[2], this.rect[3]]; }
  layer() { return this.shape; }
  superview() { return this.parent; }
  subviews() { return this.children.slice(); }
  addSubview_(v) { v.parent = this; this.children.push(v); return v; }
  removeFromSuperview() {
    if (this.parent) this.parent.children = this.parent.children.filter(v => v !== this);
    this.parent = null;
  }
  bringSubviewToFront_(v) { v.removeFromSuperview(); this.addSubview_(v); }
  isDescendantOfView_(v) { return this.parent === v || !!this.parent?.isDescendantOfView_(v); }
  isHidden() { return !!this.hidden; }
  setHidden_(v) { this.hidden = v; }
  alpha() { return this.opacity ?? 1; }
  maskView() { return this.mask; }
  setMaskView_() { throw Error("must not mask glass ancestors"); }
  setUserInteractionEnabled_(on) { this.interactive = on; }
  setAccessibilityElementsHidden_() {}
  setClipsToBounds_() {}
  setContentMode_() {}
  setTintColor_() {}
  setTextColor_(color) { this.textColor = color; }
  setLineBreakMode_(n) { this.mode = n; }
  setNumberOfLines_(n) { this.lines = n; }
  setFont_(font) { this.font = font; }
  setImage_(v) { this.image = v; }
  setBackgroundColor_(v) { this.color = v; }
  backgroundColor() { return this.color ?? null; }
  text() { return this.value; }
  setText_(v) { this.value = v; }
  sizeThatFits_() { return [this.value.length * this.font, this.font + 3]; }
  convertPoint_fromView_(point) { return [point[0] - this.rect[0], point[1] - this.rect[1]]; }
}

class EffectView extends View {
  constructor() {
    super("UIVisualEffectView");
    this.content = super.addSubview_(new View("ContentView"));
  }
  initWithEffect_(effect) { this.material = effect; return this; }
  effect() { return this.material; }
  contentView() { return this.content; }
  setCornerConfiguration_(config) { this.corners = config; }
  setOverrideUserInterfaceStyle_(style) { this.style = style; }
  addSubview_() { throw Error("put the labels inside contentView"); }
}

function setup(glass = "available") {
  const hooks = new Map(), timers = [], logs = [];
  const win = new View("UIWindow");
  const parent = win.addSubview_(new View(PARENT));
  const root = parent.addSubview_(new View(SHORT));
  const content = root.addSubview_(new View("NCNotificationSeamlessContentView"));
  const title = content.addSubview_(new View("UILabel", "小林"));
  const body = content.addSubview_(new View("UITextView", "到门口了。\n你在哪？"));
  const prefs = { diagnostics: true };
  const state = { win, parent, root, content, title, body, prefs, timers, logs,
    orientation: 3, locked: false, dest: new Obj("SBNotificationBannerDestination"), rawReads: 0, now: 10000, depth: 0, disabledActions: false };
  const request = new Obj("NCNotificationRequest", {
    sectionIdentifier: () => state.bundle || "test.chat",
    content: () => { state.rawReads++; throw Error("raw data"); },
    isCritical: () => state.critical
  });
  const vc = new Obj(VC, { delegate: () => state.dest, notificationRequest: () => request,
    parentViewController: () => state.controller, isExpanded: () => state.expanded,
    viewForPreview: () => root });
  root.window = () => state.win;
  root._viewControllerForAncestor = () => vc;
  root.notificationContentView = () => content;
  const app = new Obj("SpringBoard", { activeInterfaceOrientation: () => state.orientation });
  const manager = new Obj("Lock", { isUILocked: () => state.locked });
  const color = (w, a) => new Obj("UIColor", { w, a, CGColor: () => w });
  const types = {
    UIApplication: new Obj("App", { sharedApplication: () => app }),
    SBLockScreenManager: new Obj("Lock", { sharedInstance: () => manager }),
    UIColor: { colorWithWhite_alpha_: color, clearColor: () => color(0, 0),
      labelColor: () => "label", secondaryLabelColor: () => "secondary" },
    UIGlassEffect: new Obj("UIGlassEffect", {
      "effectWithStyle:": style => new Obj("UIGlassEffect", { style }),
      effectWithStyle_(style) { return this["effectWithStyle:"](style); }
    }),
    UICornerConfiguration: new Obj("Corners", { capsuleConfiguration: () => "capsule" }),
    UIVisualEffectView: { alloc: () => new EffectView() },
    CABasicAnimation: { animationWithKeyPath_: path => ({
      path, setFromValue_(v) { this.from = v; }, setToValue_(v) { this.to = v; },
      setDuration_(v) { this.duration = v; }, setSpeed_(v) { this.speed = v; },
      setTimeOffset_(v) { this.offset = v; },
      setFillMode_(v) { this.fill = v; },
      setRemovedOnCompletion_(v) { this.removed = v; }
    }) },
    CATransaction: { begin() { state.depth++; }, setDisableActions_(v) { state.disabledActions=v; },
      commit() { state.depth--; if (!state.depth) state.disabledActions=false; } },
    UIFont: { systemFontOfSize_: n => n, boldSystemFontOfSize_: n => n },
    UIImage: new Obj("Image", { systemImageNamed_: () => "bell",
      "_applicationIconImageForBundleIdentifier:format:scale:": id => id })
  };
  if (glass === "missing") types.UIGlassEffect = null;
  if (glass === "noCorners") types.UICornerConfiguration = null;
  if (glass === "throws") types.UIVisualEffectView.alloc = () => { throw Error("unavailable"); };
  if (glass === "nil") types.UIGlassEffect.effectWithStyle_ = () => null;
  runInNewContext(js, {
    cls: name => Object.hasOwn(types, name) ? types[name] : { alloc: () => new View(name) },
    Date: {now: () => state.now},
    pref: key => prefs[key], log: line => logs.push(line),
    device: { scale: 3, system: "27.0" }, views: () => [root],
    after: (_, callback) => timers.push(callback),
    hook: (name, sel, fn) => { hooks.set(name + "/" + sel, fn); return true; },
    onPrefs: cb => state.change = cb, onSwitch: cb => state.toggle = cb
  });
  state.call = (v, sel, result, ...args) => {
    let calls = 0;
    const value = hooks.get(v.name + "/" + sel)(v, () => { calls++; return result; }, ...args);
    assert.equal(calls, 1, "original must be called once");
    return value;
  };
  state.layout = () => state.call(root, "layoutSubviews");
  state.appear = () => state.call(vc, "viewDidAppear:");
  state.willAppear = () => state.call(vc, "viewWillAppear:");
  state.willDisappear = () => state.call(vc, "viewWillDisappear:");
  state.didDisappear = () => state.call(vc, "viewDidDisappear:");
  state.controllerLayout = () => state.call(vc,"viewDidLayoutSubviews");
  state.inside = (view, point, answer = true, event) => state.call(view, "pointInside:withEvent:", answer, point, event);
  state.card = () => {
    assert.equal(root.mask, null);
    assert.ok(root.children.length > 1, logs.join("\n"));
    return root.children.at(-1);
  };
  state.fields = () => (state.card().content || state.card()).children;
  state.stock = () => {
    assert.equal(root.mask, null);
    assert.deepEqual(root.children, [content]);
    assert.equal(content.animations.size, 0);
    assert.ok(!root.animations.has(SHADOW));
    assert.ok(!parent.animations.has(SHADOW));
  };
  return state;
}

test("landscape creates one native regular glass capsule with dynamic text in its contentView", () => {
  for (const o of [3, 4]) {
    const s = setup();
    s.orientation = o;
    s.layout();
    s.layout();
    const card = s.card(), [icon, title, body] = s.fields();
    assert.equal(card.name, "UIVisualEffectView");
    assert.equal(card.effect().name, "UIGlassEffect");
    assert.equal(card.effect().style, 0);
    assert.equal(card.corners, "capsule");
    assert.equal(card.color, undefined);
    assert.equal(card.style, 0);
    assert.equal(title.textColor, "label");
    assert.equal(body.textColor, "secondary");
    assert.equal(card.animations.size, 0);
    assert.match(s.logs.join(" "), /已启用原生液态玻璃/);
    assert.equal(card.interactive, false);
    assert.equal(card.rect[3], 30);
    assert.ok(card.rect[2] <= 400);
    assert.equal(s.root.mask, null);
    assert.equal(icon.image, "test.chat");
    assert.equal(title.value, "小林");
    assert.equal(body.value, "到门口了。 你在哪？");
    assert.equal(body.lines, 1);
    assert.equal(body.mode, 4);
    assert.equal(s.root.children.length, 2);
    assert.equal(s.timers.length, 1);
  }
});

test("portrait, unknown orientation, locked, expanded, critical and alarm stay native", () => {
  for (const props of [{ orientation: 1 }, { orientation: 2 }, { orientation: 0 },
    { locked: true }, { locked: null }, { expanded: true }, { critical: true },
    { bundle: "com.apple.mobiletimer" }, { dest: null }, { win: null },
    { controller: new Obj("NCNotificationListViewController") },
    { controller: new Obj("NCNotificationLongLookViewController") }]) {
    const s = Object.assign(setup(), props);
    s.layout();
    s.stock();
  }
});

test("banner ancestor fallback, visible late, switch off and on, rotation with no layout", () => {
  const s = setup();
  s.dest = null;
  s.parent.name = "SBBannerContainerView";
  s.win.opacity = 0;
  s.layout(); const prepared = s.card();
  assert.ok(s.content.animations.has(STOCK));
  s.timers.shift()();
  assert.equal(s.card(), prepared);
  s.win.opacity = 1;
  s.appear(); assert.equal(s.card(), prepared);
  s.toggle(false); s.stock();
  s.toggle(true); s.card();
  s.orientation = 1;
  while (s.timers.length) s.timers.shift()();
  s.stock();
});

test("hit areas respect native result and convert parent coordinates", () => {
  const s = setup();
  s.root.rect = [10, 8, 480, 86];
  s.layout();
  const [x, y, w, h] = s.card().rect;
  assert.ok(x > 0);
  assert.equal(s.inside(s.root, [x, y]), true);
  assert.equal(s.inside(s.root, [x + 4, y + 4], false), false);
  assert.equal(s.inside(s.root, [x - 1, 15]), false);
  assert.equal(s.inside(s.root, [x + w, 15]), false);
  assert.equal(s.inside(s.root, [240, y + h]), false);
  assert.equal(s.inside(s.parent, [x + 10, y + 8]), true);
  assert.equal(s.inside(s.parent, [x + 9, y + 8]), false);
  assert.equal(s.inside(s.parent, [250, 50]), false);
  assert.equal(s.inside(new View(PARENT), [250, 50]), true);
  s.toggle(false);
  assert.equal(s.inside(s.root, [1, 60]), true);
});

test("bound changes, long text, live preferences, in-place replacement", () => {
  const s = setup();
  s.title.value = "Very long sender ".repeat(10);
  s.body.value = "测试".repeat(500);
  s.layout();
  const card = s.card();
  assert.equal(card.rect[2], 400);
  s.prefs.width = 200; s.prefs.height = 100; s.prefs.appearance = "深色";
  s.change();
  assert.deepEqual(card.rect, [130, 0, 220, 40]);
  assert.equal(card.style, 2);
  s.prefs.appearance = "浅色";
  s.change();
  assert.equal(card.style, 1);
  s.prefs.showBody = false;
  s.change();
  assert.equal(s.fields()[2].value, "");
  s.bundle = "test.mail"; s.title.value = "新标题";
  s.root.rect[2] = 180;
  s.layout();
  assert.equal(s.fields()[0].image, "test.mail");
  assert.equal(s.fields()[1].value, "新标题");
  assert.ok(card.rect[2] <= 180);
  assert.equal(s.card(), card);
});

test("hidden content stays hidden, no raw request reads, no text logs", () => {
  const s = setup();
  s.body.hidden = true;
  s.layout();
  assert.equal(s.fields()[2].value, "");
  s.content.hidden = true;
  s.layout(); s.stock();
  assert.equal(s.rawReads, 0);
  assert.doesNotMatch(s.logs.join(" "), /小林|门口|test\.chat/);
});

test("detached dismissal restores after bounded grace while lock restores immediately", () => {
  const s = setup();
  s.layout(); const card = s.card();
  s.win = null;
  s.timers.shift()();
  assert.ok(s.content.animations.has(STOCK));
  assert.equal(card.hidden, true);
  s.now += 800; s.timers.shift()(); s.stock();
  assert.equal(s.timers.length, 0);
  const x = setup(); x.layout(); x.locked = true;
  x.timers.shift()(); x.stock(); assert.equal(x.timers.length, 0);
});

test("a reused short look loses its overlay when it joins the list", () => {
  const s = setup();
  s.layout(); s.card();
  s.dest = null;
  s.controller = new Obj("NCNotificationListViewController");
  s.layout(); s.stock();
  s.timers.shift()();
  assert.equal(s.timers.length, 0);
});

test("active timer removes stale overlay after state changes without layout", () => {
  for (const change of [
    s => { s.controller = new Obj("NCNotificationListViewController"); },
    s => { s.expanded = true; },
    s => { s.critical = true; },
    s => { s.bundle = "com.apple.mobiletimer"; },
    s => { s.parent.hidden = true; },
    s => { s.parent.mask = new View("NativeMask"); },
    s => { s.content.hidden = true; },
  ]) {
    const s = setup();
    s.layout(); s.card();
    change(s);
    s.timers.shift()();
    s.stock();
    assert.equal(s.inside(s.root, [1, 60]), true);
    assert.equal(s.inside(s.parent, [1, 60]), true);
    assert.equal(s.timers.length, 0);
  }
});

test("active card updates visible preview and reuse without a layout callback", () => {
  const s = setup();
  s.layout();
  const card = s.card();
  s.body.hidden = true;
  s.timers.shift()();
  assert.equal(s.fields()[2].text(), "");
  s.body.hidden = false;
  s.bundle = "test.mail";
  s.title.value = "新标题";
  s.body.value = "新消息";
  s.timers.shift()();
  assert.equal(s.card(), card);
  assert.equal(s.fields()[0].image, "test.mail");
  assert.equal(s.fields()[1].text(), "新标题");
  assert.equal(s.fields()[2].text(), "新消息");
  assert.equal(s.rawReads, 0);
  assert.equal(s.timers.length, 1);
  s.toggle(false); s.stock();
  s.timers.shift()();
  assert.equal(s.timers.length, 0);
});

test("a banner delegate cannot override a list or lock screen view ancestor", () => {
  for (const name of ["NCNotificationListView", "CSCoverSheetView", "SBLockScreenView"]) {
    const s = setup();
    s.parent.name = name;
    s.layout(); s.stock();
  }
});

test("hidden ancestor prevents an initial compact banner", () => {
  const s = setup();
  s.parent.hidden = true;
  s.layout(); s.stock();
});

test("do not overwrite masks or leave a partial card after a bridge failure", () => {
  const s = setup();
  s.root.mask = new View("NativeMask");
  s.layout();
  assert.equal(s.root.mask.name, "NativeMask");
  s.root.mask = null;
  s.parent.mask = new View("ParentMask");
  s.layout(); s.stock();
  assert.equal(s.parent.mask.name, "ParentMask");
  s.parent.mask = null;
  s.content.shape.addAnimation_forKey_ = () => { throw Error("bridge failed"); };
  s.layout();
  s.stock();
  const other = setup();
  other.layout(); other.card();
  other.root.mask = new View("DifferentMask");
  other.toggle(false);
  assert.equal(other.root.mask.name, "DifferentMask");
});

test("when only the corner API is missing the material remains native glass", () => {
  const s = setup("noCorners");
  s.layout();
  assert.equal(s.card().effect().name, "UIGlassEffect");
  assert.equal(s.card().radius, 15);
  s.prefs.height = 36;
  s.change();
  assert.equal(s.card().radius, 18);
});

test("missing, failed or nil glass construction gives a readable solid capsule", () => {
  for (const reason of ["missing", "throws", "nil"]) {
    const s = setup(reason);
    s.layout();
    assert.equal(s.card().name, "UIView");
    assert.equal(s.card().color.a, 1);
    assert.equal(s.card().radius, 15);
    assert.equal(s.fields()[1].text(), "小林");
    assert.match(s.logs.join(" "), /回退纯色/);
    s.toggle(false); s.stock();
  }
});

test("glass hides stock layers without changing text visibility or disturbing other animations", () => {
  const s = setup();
  const original = new Obj("UIColor");
  s.root.color = original;
  s.content.animations.set("slide", "native");
  s.layout();
  const pause = s.content.animations.get("com.wubarlynn.landscape-banner.stock");
  assert.deepEqual([pause.path, pause.from, pause.to, pause.speed], ["opacity", 0, 0, 0]);
  assert.equal(s.root.color.a, 0);
  assert.equal(s.content.alpha(), 1);
  assert.equal(s.root.animations.get(SHADOW).path, "shadowOpacity");
  assert.equal(s.card().animations.size, 0);
  const late = s.root.addSubview_(new View("Backdrop"));
  s.layout();
  assert.equal(late.animations.size, 1);
  late.removeFromSuperview();
  s.layout();
  assert.equal(late.animations.size, 0);
  s.toggle(false);
  assert.deepEqual([...s.content.animations], [["slide", "native"]]);
  assert.equal(s.root.color, original);
});

test("a system background change during presentation survives removal", () => {
  const s = setup();
  s.root.color = new Obj("UIColor");
  s.layout(); s.card();
  const update = new Obj("UIColor");
  s.root.color = update;
  s.toggle(false);
  s.stock();
  assert.equal(s.root.color, update);
});

test("will-appear stages the glass while the host is transparent; hidden, locked and redacted stay native", () => {
  const s = setup();
  s.win.opacity = 0;
  s.root.opacity = 0;
  s.willAppear();
  const card = s.card();
  assert.equal(s.content.animations.get(STOCK).fill, "both");
  assert.equal(s.content.animations.get(STOCK).removed, false);
  s.root.opacity = 1;
  s.win.opacity = 1;
  s.controllerLayout();
  assert.equal(s.card(), card);
  for (const change of [s => { s.win.hidden = true; }, s => { s.locked = true; },
                       s => { s.content.hidden = true; }, s => { s.expanded = true; }]) {
    const x = setup();
    x.win.opacity = 0;
    change(x);
    x.willAppear(); x.stock();
  }
});

test("native full-size shadows are suppressed on the short look and known host only and restored on expansion", () => {
  const s = setup();
  s.root.animations.set("native-shadow", "system");
  s.parent.animations.set("native-long-press", "system");
  s.layout();
  const shadow = s.root.animations.get(SHADOW);
  assert.equal(shadow.path, "shadowOpacity");
  assert.deepEqual([shadow.from, shadow.to, shadow.fill], [0,0,"both"]);
  assert.equal(s.parent.animations.get(SHADOW).path, "shadowOpacity");
  assert.equal(s.win.animations.has(SHADOW), false);
  assert.equal(s.card().animations.has(SHADOW), false);
  // A system long-press animation may add its shadow again. Refresh reasserts
  // the paused shadow, without deleting or replacing the native key.
  s.root.presentation = new Obj("CALayer", {shadowOpacity: () => 0.75});
  s.layout();
  assert.notEqual(s.root.animations.get(SHADOW), shadow);
  assert.equal(s.root.animations.get("native-shadow"), "system");
  s.expanded = true; s.layout(); s.stock();
  assert.equal(s.parent.animations.get("native-long-press"), "system");
  assert.equal(s.root.animations.get("native-shadow"), "system");
});

test("notification custom avatar image beats app icon fallback, skips hidden avatar and media thumbnail", () => {
  const s = setup();
  const app = new Obj("UIImage"), avatar = new Obj("UIImage"), attachment = new Obj("UIImage");
  s.content.subordinateIcon = () => app;
  s.content.prominentIcon = () => avatar;
  s.layout();
  assert.equal(s.fields()[0].image, avatar);
  delete s.content.prominentIcon;
  const profile = s.content.addSubview_(new View("NCNotificationAvatarView"));
  const v = profile.addSubview_(new View("UIImageView"));
  v.rect = [0,0,32,32]; v.image = () => avatar;
  const thumb = s.content.addSubview_(new View("NotificationThumbnailView"));
  const t = thumb.addSubview_(new View("UIImageView"));
  t.rect = [0,0,32,32]; t.image = () => attachment;
  s.layout(); assert.equal(s.fields()[0].image, avatar);
  profile.hidden = true;
  s.layout(); assert.equal(s.fields()[0].image, app);
  delete s.content.subordinateIcon;
  s.layout(); assert.equal(s.fields()[0].image, "test.chat");
  assert.equal(s.rawReads, 0);
});

test("custom avatar in an adjacent notification header is preferred without copying header text", () => {
  const s = setup();
  const app = new Obj("UIImage"), avatar = new Obj("UIImage");
  s.content.subordinateIcon = () => app;
  s.content.prominentIcon = () => "unexpected bridge value";
  const header = s.root.addSubview_(new View("NCNotificationHeaderContentView"));
  const profile = header.addSubview_(new View("NCNotificationContactAvatarView"));
  const image = profile.addSubview_(new View("UIImageView"));
  image.rect=[0,0,36,36]; image.image=()=>avatar;
  header.addSubview_(new View("UILabel", "Header text should not be copied"));
  s.layout();
  assert.equal(s.fields()[0].image, avatar);
  assert.equal(s.fields()[1].value, "小林");
  assert.doesNotMatch(s.fields()[2].value, /Header text/);
  header.hidden=true;
  s.layout(); assert.equal(s.fields()[0].image, app);
});

test("short notification has extra horizontal space; width remains capped by preference and host", () => {
  const s = setup();
  s.title.value = "Hi"; s.body.value = "";
  s.layout();
  assert.ok(s.card().rect[2] >= 180);
  assert.ok(s.fields()[0].rect[0] >= 10);
  s.prefs.width=220; s.title.value="Very long message".repeat(15);
  s.change(); assert.equal(s.card().rect[2],220);
  s.root.rect[2]=160; s.layout(); assert.equal(s.card().rect[2],160);
});

test("a transient first layout retries before didAppear when the window, host, mask or text becomes ready", () => {
  for (const scenario of [
    { block: s => { const win = s.win; s.win = null; return () => s.win = win; } },
    { block: s => { const dest = s.dest; s.dest = null; return () => s.dest = dest; } },
    { block: s => { s.parent.mask = new View("TransientEntranceMask"); return () => s.parent.mask = null; } },
    { block: s => { s.title.value = s.body.value = ""; return () => s.title.value = "Ready"; } },
    { block: s => { s.win.hidden = true; return () => s.win.hidden = false; } }
  ]) {
    const s = setup();
    const unblock = scenario.block(s);
    s.layout(); s.stock();
    assert.equal(s.timers.length, 1);
    s.layout(); // multiple callbacks must not duplicate the pending retry
    assert.equal(s.timers.length, 1);
    unblock();
    s.timers.shift()(); // no additional layout / willAppear / didAppear callback
    s.card();
    assert.match(s.logs.join("\n"), /时序 重试1.*已显示/);
    assert.equal(s.rawReads, 0);
    assert.equal(s.timers.length, 1); // only the active-banner timer survives
    s.toggle(false); s.stock();
    s.timers.shift()();
    assert.equal(s.timers.length, 0);
  }
});

test("pending retry is bounded, cancellable and never attaches on lock screen", () => {
  const s = setup();
  s.dest = null;
  s.layout();
  let executions = 0;
  while (s.timers.length) {
    assert.ok(++executions <= 13);
    s.timers.shift()();
  }
  s.stock();
  const locked = setup();
  locked.parent.mask = new View("TransientEntranceMask");
  locked.layout();
  locked.parent.mask = null;
  locked.locked = true;
  locked.timers.shift()();
  locked.stock();
  assert.equal(locked.timers.length, 0);
  const off = setup();
  off.dest = null; off.layout(); off.toggle(false);
  off.dest = new Obj("SBNotificationBannerDestination");
  off.timers.shift()(); off.stock();
  assert.equal(off.timers.length, 0);
});

test("switch between single and compact double line with one line per field", () => {
  const s = setup();
  s.layout();
  const card = s.card(), height = card.rect[3];
  const [image, title, body] = s.fields();
  assert.equal(title.rect[1], 0); assert.equal(body.rect[1], 0);
  s.prefs.layoutMode = "双行"; s.change();
  assert.equal(s.card(), card);
  assert.equal(card.rect[3], height + 12);
  const row = (height + 12) / 2;
  assert.equal(title.rect[0], body.rect[0]);
  assert.equal(title.rect[1], 0);
  assert.equal(body.rect[1], row);
  assert.equal(title.rect[3], row);
  assert.equal(body.rect[3], row);
  assert.equal(title.lines, 1); assert.equal(body.lines, 1);
  assert.equal(image.rect[1], (height+12-image.rect[3])/2);
  assert.equal(s.inside(s.root, [card.rect[0] + 30, height+12-1]), true);
  assert.equal(s.inside(s.root, [card.rect[0] + 30, height+12]), false);
  s.prefs.showBody = false; s.change();
  assert.equal(body.value, ""); assert.equal(title.rect[3], 42);
  s.prefs.showBody = true; s.prefs.layoutMode = "单行"; s.change();
  assert.equal(card.rect[3], height);
  assert.equal(title.rect[1], 0); assert.equal(body.rect[1], 0);
  assert.equal(s.depth, 0);
});

test("body geometry changes without inherited implicit animations and leaves native transition intact", () => {
  const s = setup();
  s.layout();
  const [image, title, body] = s.fields();
  s.root.animations.set("native-position", "system");
  body.animations.set("position", "unwanted");
  title.animations.set("bounds", "unwanted");
  let writes = 0;
  const original = body.setFrame_.bind(body);
  body.setFrame_ = f => { assert.ok(s.depth > 0 && s.disabledActions); writes++; original(f); };
  s.title.value = "Much longer title for layout";
  s.layout();
  assert.equal(writes, 1);
  assert.equal(body.animations.has("position"), false);
  assert.equal(title.animations.has("bounds"), false);
  assert.equal(s.root.animations.get("native-position"), "system");
  assert.equal(s.depth, 0);
});

test("dismissal model alpha zero keeps stock suppressed until presentation fade completes", () => {
  const s = setup();
  s.layout(); const card = s.card();
  s.win.opacity = 0;
  s.win.presentation = new Obj("CALayer", {opacity: () => .7});
  s.layout(); assert.equal(s.card(), card); assert.ok(s.content.animations.has(STOCK));
  s.now += 100; s.timers.shift()();
  assert.equal(s.card(), card); assert.ok(s.content.animations.has(STOCK));
  s.win.presentation = new Obj("CALayer", {opacity: () => 0});
  s.now += 100; s.timers.shift()(); s.stock();
  assert.equal(s.timers.length, 0);
});

test("dismissal hold is bounded and blanks old content if native labels vanish; lock restores immediately", () => {
  const s = setup();
  s.layout(); const card = s.card();
  s.title.value = s.body.value = "";
  s.layout();
  assert.equal(card.hidden, true);
  assert.equal(s.fields()[1].value, "");
  assert.ok(s.content.animations.has(STOCK));
  assert.equal(s.inside(s.root, [240, 10]), false);
  s.now += 800; s.timers.shift()(); s.stock();
  const x = setup(); x.layout();
  x.win.opacity = 0;
  x.win.presentation = new Obj("CALayer", {opacity: () => .5});
  x.layout(); x.card();
  x.locked = true; x.layout(); x.stock();
});

test("a disappearing native mask preserves mute only during a presentation transition", () => {
  const s = setup(); s.layout(); const card = s.card();
  s.parent.presentation = new Obj("CALayer", {opacity: () => .5});
  s.parent.mask = new View("ExitMask");
  s.layout(); assert.equal(s.card(), card); assert.ok(s.content.animations.has(STOCK));
  assert.equal(s.parent.mask.name,"ExitMask");
  s.now += 800; s.timers.shift()(); s.stock();
  assert.equal(s.parent.mask.name,"ExitMask");
});

test("a previously confirmed banner temporarily loses its host, blanks stale copy and recovers without releasing stock mute", () => {
  const s = setup(); s.layout(); const card = s.card();
  const dest = s.dest; s.dest = null;
  s.layout(); assert.ok(s.content.animations.has(STOCK));
  assert.equal(card.hidden, true);
  assert.equal(s.fields()[1].value, "");
  assert.match(s.logs.join("\n"), /过渡宿主暂失/);
  s.dest = dest; s.title.value = "new";
  s.now += 100; s.layout();
  assert.equal(s.card(), card); assert.equal(card.hidden, false);
  assert.equal(s.fields()[1].value, "new");
  assert.ok(s.content.animations.has(STOCK));
  s.dest = null; s.layout();
  s.now += 800; s.timers.shift()(); s.stock();
});

test("reparenting or removing the owned capsule does not make stock reappear while host is still confirmed", () => {
  const s = setup(); s.layout(); const card = s.card();
  const old = s.parent;
  const fresh = s.win.addSubview_(new View(PARENT));
  s.root.removeFromSuperview(); fresh.addSubview_(s.root);
  card.removeFromSuperview();
  s.timers.shift()();
  assert.equal(s.card(), card);
  assert.ok(s.content.animations.has(STOCK));
  assert.ok(!old.animations.has(SHADOW));
  assert.ok(fresh.animations.has(SHADOW));
  s.toggle(false); s.stock();
  assert.ok(!fresh.animations.has(SHADOW));
});

test("touch transition reasserts paused stock opacity if native highlight overrides or drops it", () => {
  const s = setup(); s.layout(); const card = s.card();
  const first = s.content.animations.get(STOCK);
  const [x,y] = card.rect;
  assert.equal(s.inside(s.root,[x+5,y+5],true,new Obj("UIEvent")),true);
  assert.equal(s.timers.length,2); // regular watch + short touch burst
  s.content.animations.set("system-highlight", "native");
  s.content.presentation = new Obj("CALayer", {opacity: () => .8});
  s.now += 25; s.timers.pop()();
  assert.notEqual(s.content.animations.get(STOCK),first);
  assert.equal(s.content.animations.get("system-highlight"),"native");
  s.content.animations.delete(STOCK);
  s.now += 55; s.timers.pop()();
  assert.ok(s.content.animations.has(STOCK));
  s.expanded = true;
  s.now += 100; s.timers.pop()();
  assert.ok(!s.content.animations.has(STOCK));
  assert.deepEqual(s.root.children,[s.content]);
  assert.equal(s.content.animations.get("system-highlight"),"native");
});

test("detached and unconfirmed host never suppress explicit list, lock or expanded view", () => {
  for (const change of [s=>s.locked=true, s=>s.expanded=true, s=>s.controller=new Obj("NCNotificationListViewController")]) {
    const s = setup(); s.layout();
    s.dest=null; s.win=null; change(s); s.layout(); s.stock();
  }
});

test("slow interactive dismissal holds across the former 750ms deadline and does not reprepare a retired view", () => {
  const s = setup(); s.layout(); const card = s.card();
  // willDisappear may precede the first transparency update.
  s.willDisappear();
  s.win.opacity=0;
  s.win.presentation=new Obj("CALayer", {opacity:()=>0.6});
  s.layout();
  s.now+=900; s.timers.shift()(); // previous implementation would restore the large banner here
  assert.ok(s.content.animations.has(STOCK)); assert.equal(s.card(),card);
  s.now+=1500; s.layout(); assert.ok(s.content.animations.has(STOCK));
  // Model and presentation can both be transparent during a snapshot-driven
  // interactive swipe. Wait for the actual disappearance callback.
  s.win.presentation=new Obj("CALayer", {opacity:()=>0});
  s.layout(); assert.ok(s.content.animations.has(STOCK)); assert.equal(card.hidden,true);
  s.didDisappear(); s.stock();
  s.layout(); s.stock(); // avoid immediately pre-staging the old departing view again
  s.win.opacity=1; s.win.presentation=null;
  s.willAppear(); s.card(); // a real new appearance is allowed
  s.toggle(false); s.stock();
});

test("active pan renews the attached fade hold past fail-safe; lock still restores immediately", () => {
  const s=setup(); s.layout();
  let gestureState=2;
  s.root.gestureRecognizers=()=>[new Obj("UIPanGestureRecognizer", {state:()=>gestureState})];
  s.win.opacity=0; s.win.presentation=new Obj("CALayer", {opacity:()=>.45});
  s.willDisappear();
  s.now+=7900; s.layout(); assert.ok(s.content.animations.has(STOCK));
  s.now+=1000; s.layout(); assert.ok(s.content.animations.has(STOCK));
  gestureState=3; s.locked=true; s.layout(); s.stock();
});

test("compact double line follows custom base height and never exceeds host bounds", () => {
  const s=setup(); s.prefs.layoutMode="双行"; s.prefs.height=24; s.change(); s.layout();
  assert.equal(s.card().rect[3],36);
  s.prefs.height=40; s.change(); assert.equal(s.card().rect[3],52);
  s.root.rect[3]=44; s.layout(); assert.equal(s.card().rect[3],44);
});

test("published JinSB package has the current manifest, script and checksum", () => {
  const index = JSON.parse(read("repo.json"));
  const [p] = index.packages;
  const data = read(p.file);
  assert.equal(p.sha256, createHash("sha256").update(data).digest("hex"));
  assert.deepEqual(JSON.parse(data), { ...config, script: js });
  assert.equal(p.id, config.id);
  assert.equal(p.version, config.version);
});
