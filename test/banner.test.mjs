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

class Obj {
  constructor(name, methods = {}) { this.name = name; Object.assign(this, methods); }
  class() { return this.name; }
  isEqual_(value) { return this === value; }
  isKindOfClass_(name) { return this.name === name; }
  respondsToSelector_(sel) { return typeof this[sel] === "function"; }
  call(sel, ...args) { return this[sel](...args); }
}

class View extends Obj {
  constructor(name, text = "") {
    super(name);
    this.value = text;
    this.children = [];
    this.shape = { setCornerRadius_: n => this.radius = n, setBorderWidth_() {},
      setBorderColor_() {}, mask: () => this.mask };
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
  alpha() { return this.opacity ?? 1; }
  maskView() { return this.mask; }
  setMaskView_(v) { this.mask = v; }
  setUserInteractionEnabled_(on) { this.interactive = on; }
  setAccessibilityElementsHidden_() {}
  setClipsToBounds_() {}
  setContentMode_() {}
  setTintColor_() {}
  setTextColor_() {}
  setLineBreakMode_(n) { this.mode = n; }
  setNumberOfLines_(n) { this.lines = n; }
  setFont_(font) { this.font = font; }
  setImage_(v) { this.image = v; }
  setBackgroundColor_(v) { this.color = v; }
  text() { return this.value; }
  setText_(v) { this.value = v; }
  sizeThatFits_() { return [this.value.length * this.font, this.font + 3]; }
  convertPoint_fromView_(point) { return [point[0] - this.rect[0], point[1] - this.rect[1]]; }
}

function setup() {
  const hooks = new Map(), timers = [], logs = [];
  const win = new View("UIWindow");
  const parent = win.addSubview_(new View(PARENT));
  const root = parent.addSubview_(new View(SHORT));
  const content = root.addSubview_(new View("NCNotificationSeamlessContentView"));
  const title = content.addSubview_(new View("UILabel", "小林"));
  const body = content.addSubview_(new View("UITextView", "到门口了。\n你在哪？"));
  const prefs = { diagnostics: true };
  const state = { win, parent, root, content, title, body, prefs, timers, logs,
    orientation: 3, locked: false, dest: new Obj("SBNotificationBannerDestination"), rawReads: 0 };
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
  const color = (w, a) => ({ w, a, CGColor: () => w });
  const types = {
    UIApplication: new Obj("App", { sharedApplication: () => app }),
    SBLockScreenManager: new Obj("Lock", { sharedInstance: () => manager }),
    UIColor: { blackColor: () => color(0, 1), colorWithWhite_alpha_: color },
    UIFont: { systemFontOfSize_: n => n, boldSystemFontOfSize_: n => n },
    UIImage: new Obj("Image", { systemImageNamed_: () => "bell",
      "_applicationIconImageForBundleIdentifier:format:scale:": id => id })
  };
  runInNewContext(js, {
    cls: name => types[name] ?? { alloc: () => new View(name) },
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
  state.inside = (view, point, answer = true) => state.call(view, "pointInside:withEvent:", answer, point);
  state.card = () => {
    assert.ok(root.mask, logs.join("\n"));
    return root.children[1];
  };
  state.stock = () => { assert.equal(root.mask, null); assert.deepEqual(root.children, [content]); };
  return state;
}

test("landscape left/right render one opaque, rounded, single-line card", () => {
  for (const o of [3, 4]) {
    const s = setup();
    s.orientation = o;
    s.layout();
    s.layout();
    const card = s.card(), [icon, title, body] = card.children;
    assert.equal(card.color.a, 1);
    assert.equal(card.radius, 15);
    assert.equal(card.interactive, false);
    assert.equal(card.rect[3], 30);
    assert.ok(card.rect[2] <= 340);
    assert.deepEqual(card.rect, s.root.mask.rect);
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
  s.layout(); s.stock();
  s.win.opacity = 1;
  s.appear(); s.card();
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
  assert.equal(card.rect[2], 340);
  s.prefs.width = 200; s.prefs.height = 100; s.prefs.appearance = "深色";
  s.change();
  assert.deepEqual(card.rect, [130, 0, 220, 40]);
  assert.equal(card.color.w, 0.13);
  s.prefs.showBody = false;
  s.change();
  assert.equal(card.children[2].value, "");
  s.bundle = "test.mail"; s.title.value = "新标题";
  s.root.rect[2] = 180;
  s.layout();
  assert.equal(card.children[0].image, "test.mail");
  assert.equal(card.children[1].value, "新标题");
  assert.ok(card.rect[2] <= 180);
  assert.equal(s.card(), card);
});

test("hidden content stays hidden, no raw request reads, no text logs", () => {
  const s = setup();
  s.body.hidden = true;
  s.layout();
  assert.equal(s.card().children[2].value, "");
  s.content.hidden = true;
  s.layout(); s.stock();
  assert.equal(s.rawReads, 0);
  assert.doesNotMatch(s.logs.join(" "), /小林|门口|test\.chat/);
});

test("dismissal or lock removes changes and stops the one-shot timer", () => {
  for (const props of [{ win: null }, { locked: true }]) {
    const s = setup();
    s.layout(); s.card();
    Object.assign(s, props);
    s.timers.shift()();
    s.stock();
    assert.equal(s.timers.length, 0);
  }
});

test("a reused short look loses its overlay when it joins the list", () => {
  const s = setup();
  s.layout(); s.card();
  s.dest = null;
  s.layout(); s.stock();
  s.timers.shift()();
  assert.equal(s.timers.length, 0);
});

test("do not overwrite masks or leave a partial card after a bridge failure", () => {
  const s = setup();
  s.root.mask = new View("NativeMask");
  s.layout();
  assert.equal(s.root.mask.name, "NativeMask");
  s.root.mask = null;
  s.root.setMaskView_ = () => { throw Error("bridge failed"); };
  s.layout();
  s.stock();
  const other = setup();
  other.layout(); other.card();
  other.root.mask = new View("DifferentMask");
  other.toggle(false);
  assert.equal(other.root.mask.name, "DifferentMask");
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
