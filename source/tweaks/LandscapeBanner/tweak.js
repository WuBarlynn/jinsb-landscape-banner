// 横屏小横幅 · JinSB / SpringBoard. Only decorate an existing short-look banner.
(() => {
  "use strict";
  const SHORT = "NCNotificationShortLookView";
  const DEST = "SBNotificationBannerDestination";
  const hosts = ["NCNotificationViewControllerView", "_NCNotificationViewControllerView",
    "SBNotificationBannerView", "BNPresentableViewControllerView"];
  const active = new Set();
  const pending = new Set();
  const retired = new Set();
  let traceCount = 0;
  const traceEpoch = Date.now();
  const warned = new Set();
  let enabled = true;
  let updating = false;
  let settings = options();

  function options() {
    function number(key, fallback, min, max) {
      const v = pref(key);
      return v == null || !Number.isFinite(Number(v)) ? fallback :
        Math.min(max, Math.max(min, Math.round(Number(v))));
    }
    return {
      height: number("height", 30, 24, 40),
      width: number("width", 400, 220, 600),
      mode: pref("layoutMode") === "双行" ? "双行" : "单行",
      appearance: pref("appearance") || "跟随系统",
      body: pref("showBody") == null || !!pref("showBody"),
      debug: !!pref("diagnostics")
    };
  }

  function report(message) {
    if (settings.debug && !warned.has(message)) {
      warned.add(message);
      log("[横屏小横幅] " + message);
    }
  }
  function get(obj, selector) {
    try { return obj && obj.respondsToSelector_(selector) ? obj.call(selector) : null; }
    catch (_) { return null; }
  }
  const classes = new Map();
  function is(obj, name) {
    if (!obj) return false;
    try {
      if (!classes.has(name)) classes.set(name, cls(name));
      return !!classes.get(name) && !!obj.isKindOfClass_(name);
    } catch (_) { return false; }
  }
  // JinSB may return different JS proxies for the same UIView.
  function same(a, b) {
    try { return a === b || !!(a && b && a.isEqual_(b)); } catch (_) { return false; }
  }
  function landscape(window) {
    const app = cls("UIApplication").sharedApplication();
    let o = Number(get(app, "activeInterfaceOrientation"));
    if (!(o >= 1 && o <= 4)) {
      const scene = get(window, "windowScene");
      o = Number(get(get(scene, "effectiveGeometry"), "interfaceOrientation") ||
        get(scene, "interfaceOrientation") || get(app, "_frontMostAppOrientation"));
    }
    return o === 3 || o === 4;
  }
  function unlocked() {
    const manager = get(cls("SBLockScreenManager"), "sharedInstance");
    const locked = get(manager, "isUILocked");
    const showing = get(manager, "isLockScreenVisible");
    const covered = get(manager, "isLockScreenActive");
    return (locked != null || showing != null || covered != null) &&
      !locked && !showing && !covered;
  }

  function bannerContext(root) {
    const controller = get(root, "_viewControllerForAncestor");
    // A positive banner match is required to decorate a new view. During
    // touch/dismissal a previously confirmed view can lose its controller for
    // a moment. Distinguish that from an explicit list/lock/expanded host.
    const excluded = /NotificationList|CoverSheet|LockScreen|LongLook/;
    let banner = false;
    for (let c = controller, depth = 0; c && depth < 5; c = get(c, "parentViewController"), depth++) {
      const name = String(c.class());
      if (excluded.test(name)) return {controller, vc: null, excluded: true};
      if (is(get(c, "delegate"), DEST) || is(c, "SBNotificationPresentableViewController") ||
          /^(SB|BN|NC).*Banner/.test(name)) banner = true;
    }
    // Still check ancestors if the controller pointer itself is temporarily nil.
    for (let p = root.superview(), depth = 0; p && depth < 10; p = p.superview(), depth++) {
      const name = String(p.class());
      if (excluded.test(name)) return {controller, vc: null, excluded: true};
      if (/^_?(SB|BN|NC).*Banner/.test(name)) banner = true;
    }
    return {controller, vc: banner ? controller : null, excluded: false};
  }

  function clean(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  }
  function visible(view) {
    return !view.isHidden() && Number(view.alpha()) > 0.01;
  }
  // An alpha-zero ancestor during the system entrance transition is not the
  // same as hidden/redacted notification content. Prepare before the first
  // visible frame, but never prepare on an explicitly hidden hierarchy.
  function windowVisibility(root, win) {
    let transparent = false;
    for (let v = root, depth = 0; v && depth < 32; v = v.superview(), depth++) {
      if (v.isHidden()) return "hidden";
      if (!(Number(v.alpha()) > 0.01)) transparent = true;
      if (same(v, win)) return transparent ? "transparent" : "visible";
    }
    return "hidden";
  }
  // Use native image objects or the actual visible icon view, not a request's
  // contents, attachments, URLs, or an app icon if a custom icon is available.
  function iconImage(value, root) {
    if (is(value, "UIImage")) return value;
    if (!is(value, "UIImageView") || !visible(value)) return null;
    let attached = false;
    for (let v = value, depth = 0; v && depth < 16; v = get(v, "superview"), depth++) {
      if (same(v, root)) { attached = true; break; }
      if (!visible(v)) return null;
    }
    if (!attached) return null;
    const b = value.bounds();
    if (!(b[2] >= 12 && b[3] >= 12 && b[2] <= 120 && b[3] <= 120 &&
          b[2] / b[3] >= 0.65 && b[2] / b[3] <= 1.55)) return null;
    const img = get(value, "image");
    return is(img, "UIImage") ? img : null;
  }
  // Inspect only text actually rendered in the content subtree. In particular,
  // never use notificationRequest.content, bulletin or accessibility descriptions.
  function readLine(root, overlay, preparing) {
    let icon = null, iconPriority = -1;
    const lines = [];
    let budget = 60;
    function offer(value, priority) {
      if (priority <= iconPriority) return;
      const img = iconImage(value, root);
      if (img) { icon = img; iconPriority = priority; }
    }
    const excluded = /DateLabel|RelativeDate|Timestamp|Thumbnail|Attachment|Accessory|Outgoing|ActionButton|Badge/i;
    const custom = /Avatar|Contact|Sender|Person|Profile|ProminentIcon|PrimaryIcon/i;
    const iconContainer = /NotificationIcon|IconView|IconContainer|Header/i;
    function inspectIcons(v) {
      // An existing icon view is authoritative about its visibility. Only
      // fall back to a native image property if that view accessor is absent.
      for (const [viewKey, imageKey, priority] of [
        ["avatarImageView", "avatarImage", 100], ["contactImageView", "contactIcon", 100],
        ["prominentIconView", "prominentIcon", 80], ["primaryIconView", "primaryIcon", 80],
        ["subordinateIconView", "subordinateIcon", 20]
      ]) {
        const iconView = get(v, viewKey);
        offer(iconView || get(v, imageKey), priority);
      }
    }
    function visit(v, depth, context, iconsOnly = false) {
      if (!v || depth > 8 || --budget < 0 || same(v, overlay) || !visible(v) ||
          (iconsOnly && same(v, content))) return;
      const name = String(v.class());
      if (excluded.test(name)) return;
      if (is(v, "UILabel") || is(v, "UITextView")) {
        if (iconsOnly) return;
        const bounds = v.bounds();
        if (!(bounds[2] > 0 && bounds[3] > 0)) return;
        const text = clean(v.text());
        if (text && !lines.includes(text)) lines.push(text);
        return;
      }
      const priority = custom.test(name) ? 100 : iconContainer.test(name) ? 65 : context;
      if (is(v, "UIImageView")) {
        if (priority > 0) offer(v, priority);
        return;
      }
      if (is(v, "NCNotificationSeamlessContentView") || is(v, "NCNotificationContentView") ||
          is(v, SHORT) || /Notification.*Header/i.test(name)) inspectIcons(v);
      for (const child of v.subviews()) {
        if (budget <= 0) break;
        visit(child, depth + 1, priority, iconsOnly);
      }
    }
    const content = get(root, "notificationContentView") || get(root, "_notificationContentView");
    if (content && content.isDescendantOfView_(root)) {
      // A hidden content container can contain labels with old, non-redacted text.
      for (let p = content.superview(); p && !same(p, root); p = p.superview()) {
        if (!visible(p)) return null;
      }
      visit(content, 0, 0);
      // Some newer layouts place the actual sender avatar beside, rather than
      // inside, notificationContentView. Do a bounded icon-only walk outside
      // that subtree; never collect extra text from chrome or attachments.
      if (iconPriority < 100) {
        inspectIcons(root);
        for (const child of root.subviews()) {
          if (budget <= 0) break;
          visit(child, 1, 0, true);
        }
      }
    } else if (preparing && !visible(root)) {
      // The root itself may be transparent before presentation. Its rendered
      // content descendants must still pass the same visibility checks.
      for (const child of root.subviews()) visit(child, 1, 0);
    } else {
      visit(root, 0, 0);
    }
    if (!lines.length) return null;
    return { title: lines[0], body: settings.body ? lines.slice(1, 4).join(" · ") : "", icon };
  }

  function appImage(identifier, nativeIcon) {
    const Image = cls("UIImage");
    if (is(nativeIcon, "UIImage")) return nativeIcon;
    if (identifier && Image.respondsToSelector_("_applicationIconImageForBundleIdentifier:format:scale:")) {
      try {
        const img = Image.call("_applicationIconImageForBundleIdentifier:format:scale:",
          identifier, 2, Number(device.scale) || 3);
        if (img) return img;
      } catch (_) {}
    }
    return Image.systemImageNamed_("bell.fill");
  }

  function makeView(name) {
    const v = cls(name).alloc().initWithFrame_([0, 0, 0, 0]);
    v.setUserInteractionEnabled_(false);
    return v;
  }
  function label() {
    const v = makeView("UILabel");
    v.setNumberOfLines_(1);
    v.setLineBreakMode_(4); // NSLineBreakByTruncatingTail
    return v;
  }
  function makeCard() {
    try {
      const Glass = cls("UIGlassEffect");
      const EffectView = cls("UIVisualEffectView");
      if (Glass && EffectView && Glass.respondsToSelector_("effectWithStyle:")) {
        const effect = Glass.effectWithStyle_(0); // UIGlassEffectStyleRegular
        if (effect) {
          const card = EffectView.alloc().initWithEffect_(effect);
          const content = card && card.contentView();
          if (content && card.effect()) {
            const capsule = get(cls("UICornerConfiguration"), "capsuleConfiguration");
            const nativeCorners = !!capsule && card.respondsToSelector_("setCornerConfiguration:");
            if (nativeCorners) card.setCornerConfiguration_(capsule);
            else card.setClipsToBounds_(true);
            card.setUserInteractionEnabled_(false);
            return { card, content, glass: true, nativeCorners };
          }
        }
      }
    } catch (_) {
      // An older bridge can expose a class but fail to construct the effect.
    }
    const card = makeView("UIView");
    card.setClipsToBounds_(true);
    return { card, content: card, glass: false };
  }

  // Glass needs an unobstructed backdrop. A mask on any ancestor of
  // UIVisualEffectView is unsupported. Only suppress the stock layers'
  // presentation, leaving their model values, layout and hit testing intact.
  const muteKey = "com.wubarlynn.landscape-banner.stock";
  const shadowKey = "com.wubarlynn.landscape-banner.shadow";
  function hasMask(view) {
    for (let v = view; v; v = v.superview()) {
      if (v.maskView() || v.layer().mask()) return true;
    }
    return false;
  }
  // A paused constant animation is immediate and leaves the system model
  // values intact, including layout/accessibility and its own animations.
  function freeze(layer, path, key) {
    const pause = cls("CABasicAnimation").animationWithKeyPath_(path);
    pause.setFromValue_(0);
    pause.setToValue_(0);
    pause.setDuration_(1);
    pause.setSpeed_(0);
    pause.setTimeOffset_(0.5);
    pause.setFillMode_("both");
    pause.setRemovedOnCompletion_(false);
    layer.addAnimation_forKey_(pause, key);
  }
  function releaseShadow(r, layer) {
    // There may be more than one short-look in a known banner host.
    for (const other of active) {
      if (other !== r && other.shadows.some(l => same(l, layer))) return;
    }
    layer.removeAnimationForKey_(shadowKey);
  }
  function suppressShadows(r) {
    const views = [r.root, ...r.parents];
    for (let p = r.root.superview(), depth = 0; p && depth < 6; p = p.superview(), depth++) {
      if (/^_?(SB|BN|NC).*Banner/i.test(String(p.class())) && !views.some(v => same(v, p))) views.push(p);
    }
    const layers = views.map(v => v.layer()).filter(Boolean);
    report("阴影适配 " + views.map(v => String(v.class())).join(", "));
    for (const old of r.shadows) {
      if (!layers.some(l => same(old, l))) releaseShadow(r, old);
    }
    r.shadows = layers;
    for (const layer of layers) {
      // Do not touch the capsule's own glass material/shadow. Only the known
      // short-look and banner hosts can produce the old full-size shadow.
      // If a new native long-press animation overtakes suppression, reapply.
      try {
        const presentation = get(layer, "presentationLayer");
        const showed = Number(get(presentation, "shadowOpacity")) > 0.01;
        if (!layer.animationForKey_(shadowKey) || showed) freeze(layer, "shadowOpacity", shadowKey);
      } catch (_) { /* unsupported host shadow must not remove the card */ }
    }
  }
  function suppressStock(r, force = false) {
    const own = r.card.layer();
    const stock = (r.root.layer().sublayers() || []).filter(layer => !same(layer, own));
    for (const old of r.muted) {
      if (!stock.some(layer => same(layer, old))) old.removeAnimationForKey_(muteKey);
    }
    r.muted = stock;
    for (const layer of stock) {
      // Native touch highlights can install a later opacity animation without
      // removing our key. Reassert if the presentation actually becomes visible.
      const opacity = get(get(layer, "presentationLayer"), "opacity");
      if (force || !layer.animationForKey_(muteKey) || (opacity != null && Number(opacity) > 0.01)) {
        freeze(layer, "opacity", muteKey);
      }
    }
    suppressShadows(r);
    const current = r.root.backgroundColor();
    if (current && !same(current, r.clear)) {
      r.background = current;
      r.root.setBackgroundColor_(r.clear);
    }
  }
  function makeRecord(root) {
    const { card, content, glass, nativeCorners } = makeCard();
    const image = makeView("UIImageView");
    const title = label(), body = label();
    // The system short look remains the accessibility and gesture target.
    card.setAccessibilityElementsHidden_(true);
    image.setContentMode_(1);
    image.setClipsToBounds_(true);
    content.addSubview_(image);
    content.addSubview_(title);
    content.addSubview_(body);
    return { root, card, glass, nativeCorners, image, title, body, muted: [], shadows: [], preparingUntil: 0, exitHoldUntil: 0, longExit: false, interactiveExit: false, disappearing: false, didDisappear: false, transitionUntil: 0, burst: false, clear: cls("UIColor").clearColor(),
      parents: [], rect: null, dead: false };
  }
  function geometry(bounds, titleWidth, bodyWidth, opts) {
    const two = opts.mode === "双行";
    const height = Math.min(opts.height + (two ? 12 : 0), Math.floor(bounds[3]));
    const size = Math.min(two ? 30 : 24, height - 8);
    const left = Math.ceil((height - size) / 2) + (two ? 2 : 8);
    const start = left + size + 9, gap = 9, right = 20;
    const total = start + (two ? Math.max(titleWidth, bodyWidth) : titleWidth + (bodyWidth ? gap + bodyWidth : 0)) + right;
    const width = Math.min(opts.width, Math.floor(bounds[2]), Math.max(180, Math.ceil(total)));
    const available = Math.max(0, width - start - right);
    const rect = [bounds[0] + Math.floor((bounds[2] - width) / 2), bounds[1], width, height];
    const image = [left, (height - size) / 2, size, size];
    if (two) {
      const top = Math.floor(height / 2);
      return {rect, image, title: [start, 0, available, bodyWidth ? top : height],
        body: [start, top, available, height - top]};
    }
    const titleLimit = Math.max(Math.floor(available * 0.43), available - gap - Math.ceil(bodyWidth));
    const first = bodyWidth ? Math.min(Math.ceil(titleWidth), titleLimit) : available;
    const second = Math.max(0, available - first - gap);
    return {rect, image, title: [start, 0, first, height], body: [start + first + gap, 0, second, height]};
  }
  // Limit the transaction to our own card/text layout, so an inherited native
  // entrance/exit animation does not briefly tween the body label's position.
  function withoutImplicitAnimations(fn) {
    let transaction = null, began = false;
    try {
      transaction = cls("CATransaction");
      if (transaction) {
        transaction.begin();
        began = true;
        transaction.setDisableActions_(true);
      }
    } catch (_) {}
    try { return fn(); }
    finally { if (began) try { transaction.commit(); } catch (_) {} }
  }

  function darkAppearance(root) {
    if (settings.appearance === "深色") return true;
    if (settings.appearance === "浅色") return false;
    return Number(get(get(root, "traitCollection"), "userInterfaceStyle")) === 2;
  }
  function draw(r, line, identifier, bounds) {
    const { root, card, image, title, body } = r;
    const dark = darkAppearance(root);
    const two = settings.mode === "双行";
    const h = Math.min(settings.height + (two ? 12 : 0), Math.floor(bounds[3]));
    const fontSize = two ? Math.min(15, Math.round(settings.height * 0.46), Math.max(9, Math.floor(h / 2) - 3)) :
      Math.min(15, Math.round(h * 0.46));
    const Color = cls("UIColor"), Font = cls("UIFont");
    const white = (w, alpha) => Color.colorWithWhite_alpha_(w, alpha);
    withoutImplicitAnimations(() => {
    if (r.style !== settings || r.dark !== dark || r.h !== h) {
      if (!r.nativeCorners) card.layer().setCornerRadius_(h / 2);
      if (r.glass) {
        const style = settings.appearance === "深色" ? 2 : settings.appearance === "浅色" ? 1 : 0;
        card.setOverrideUserInterfaceStyle_(style);
        title.setTextColor_(Color.labelColor());
        body.setTextColor_(Color.secondaryLabelColor());
        image.setTintColor_(Color.labelColor());
      } else {
        card.setBackgroundColor_(white(dark ? 0.13 : 0.98, 1));
        card.layer().setBorderWidth_(0.5);
        card.layer().setBorderColor_(white(dark ? 1 : 0, 0.19).CGColor());
        title.setTextColor_(white(dark ? 1 : 0.06, 1));
        body.setTextColor_(white(dark ? 0.89 : 0.22, 1));
        image.setTintColor_(white(dark ? 0.9 : 0.2, 1));
      }
      title.setFont_(Font.boldSystemFontOfSize_(fontSize));
      body.setFont_(Font.systemFontOfSize_(fontSize));
      r.style = settings;
      r.dark = dark;
      r.h = h;
    }
    if (!r.hasIcon || r.identifier !== identifier || !same(r.icon, line.icon)) {
      image.setImage_(appImage(identifier, line.icon));
      r.hasIcon = true;
      r.identifier = identifier;
      r.icon = line.icon;
    }
    if (line.title !== title.text()) title.setText_(line.title);
    if (line.body !== body.text()) body.setText_(line.body);
    const size = v => Math.ceil(v.sizeThatFits_([4096, h])[0]);
    const g = geometry(bounds, size(title), line.body ? size(body) : 0, settings);
    if (!g.rect.every(Number.isFinite) || !g.title.every(Number.isFinite)) throw Error("layout");
    const key = g.rect.concat(g.title, g.body, g.image).join(",");
    if (r.layout !== key) {
      card.setFrame_(g.rect);
      get(card, "layoutIfNeeded");
      image.setFrame_(g.image);
      image.layer().setCornerRadius_(g.image[2] * 0.23);
      title.setFrame_(g.title);
      body.setFrame_(g.body);
      // Clear only implicit geometry animations on the three owned children,
      // never on the root/host or the native glass effect sublayers.
      for (const child of [image, title, body]) {
        const layer = child.layer();
        for (const k of ["position", "bounds"]) layer.removeAnimationForKey_(k);
      }
      r.layout = key;
    }
    if (!r.rect || !same(card.superview(), root)) {
      root.addSubview_(card);
    } else if (!same(root.subviews().slice(-1)[0], card)) {
      root.bringSubviewToFront_(card);
    }
    if (r.blankWhileExiting) { card.setHidden_(false); r.blankWhileExiting = false; }
    r.rect = g.rect;
    });
    suppressStock(r);
    report(r.glass ? "已启用原生液态玻璃" : "原生液态玻璃不可用，已回退纯色");
  }

  function remove(r) {
    if (!r || r.dead) return;
    r.dead = true;
    active.delete(r);
    try { r.card.removeFromSuperview(); } catch (_) {}
    for (const layer of r.muted) {
      try { layer.removeAnimationForKey_(muteKey); } catch (_) {}
    }
    for (const layer of r.shadows) {
      try { releaseShadow(r, layer); } catch (_) {}
    }
    try {
      if (r.background && same(r.root.backgroundColor(), r.clear)) r.root.setBackgroundColor_(r.background);
    } catch (_) {}
  }
  function record(root) {
    for (const r of active) if (same(root, r.root)) return r;
    return null;
  }
  // UIView.alpha is a model value. During native dismissal it can become
  // zero before the presentation layer finishes fading; removing our mute at
  // that moment would reveal the original large notification for a frame.
  function presentationGone(root, win) {
    for (let v = root, depth = 0; v && depth < 32; v = v.superview(), depth++) {
      if (v.isHidden()) return true;
      if (!(Number(v.alpha()) > 0.01)) {
        const presentation = get(v.layer(), "presentationLayer");
        const opacity = get(presentation, "opacity");
        if (opacity != null && Number(opacity) <= 0.01) return true;
      }
      if (same(v, win)) break;
    }
    return false;
  }
  function presentationFading(root, win) {
    for (let v = root, depth = 0; v && depth < 32; v = v.superview(), depth++) {
      const model = Number(v.alpha());
      const opacity = get(get(v.layer(), "presentationLayer"), "opacity");
      if (opacity != null && Number(opacity) < model - 0.03) return true;
      if (same(v, win)) break;
    }
    return false;
  }
  function updateParents(r) {
    const parent = r.root.superview();
    if (same(parent, r.parent)) return;
    r.parent = parent;
    r.parents = [];
    for (let p = parent, depth = 0; p && depth < 6; p = p.superview(), depth++) {
      if (hosts.some(name => is(p, name))) r.parents.push(p);
    }
  }
  function activePan(r) {
    // Read only the state of already-installed recognizers on this known
    // banner and its known parents. No new recognizer or global hook.
    try {
      for (const v of [r.root, ...r.parents]) {
        const recognizers = get(v, "gestureRecognizers");
        if (!Array.isArray(recognizers)) continue;
        for (const g of recognizers.slice(0, 12)) {
          if (is(g, "UIPanGestureRecognizer")) {
            const state = Number(get(g, "state"));
            if (state === 1 || state === 2) return true;
          }
        }
      }
    } catch (_) {}
    return false;
  }
  function holdExit(r, blank = false, long = false, moving = false) {
    const now = Date.now();
    // An attached, confirmed swipe may last seconds; the 750ms limit is only
    // for unknown/detached contexts. Prefer lifecycle/presentation completion.
    // Eight seconds is a fail-safe for stuck views, not a gesture duration;
    // an actually active native pan extends it until the gesture finishes.
    if (!r.exitHoldUntil || r.longExit !== long) {
      r.longExit = long;
      r.exitHoldUntil = now + (long ? 8000 : 750);
    }
    if (long && moving) r.exitHoldUntil = Math.max(r.exitHoldUntil, now + 1500);
    if (now >= r.exitHoldUntil) return false;
    if (blank && !r.blankWhileExiting) {
      // The native text may have been removed for redaction or reuse. Never
      // continue to display a stale copy merely to avoid a dismissal flash.
      withoutImplicitAnimations(() => {
        r.title.setText_(""); r.body.setText_(""); r.image.setImage_(null);
        r.card.setHidden_(true);
      });
      r.hasIcon = false;
      r.blankWhileExiting = true;
    }
    updateParents(r);
    suppressStock(r);
    return true;
  }

  function forgetRetired(root) {
    for (const item of retired) if (same(item.root, root)) retired.delete(item);
  }
  function markRetired(root) {
    forgetRetired(root);
    if (retired.size >= 6) retired.delete(retired.values().next().value);
    const item = {root};
    retired.add(item);
    after(2.5, () => retired.delete(item));
  }
  // The first layout can arrive before the controller, rendered labels, or
  // a transient entrance mask is ready. In that case there is no active card
  // yet, so the regular watch() will not run. Do not wait for didAppear (which
  // can arrive seconds later). Retry only this candidate, never scan windows.
  function cancelPending(root) {
    for (const p of pending) if (same(p.root, root)) pending.delete(p);
  }
  function schedulePending(root) {
    if (!enabled || pending.size >= 4 || [...pending].some(p => same(p.root, root))) return;
    const p = {root, attempts: 0, started: Date.now()};
    pending.add(p);
    function retry() {
      if (!enabled || !pending.has(p)) return;
      if (++p.attempts > 12 || Date.now() - p.started > 2300) { pending.delete(p); return; }
      const status = refresh(root, true, "重试" + p.attempts, true);
      if (status === "waiting" && pending.has(p)) after(0.12, retry);
      else pending.delete(p);
    }
    after(0.12, retry);
  }
  function refresh(root, allowPrepare = false, source = "其他", fromRetry = false) {
    if (updating) return "busy";
    updating = true;
    let r, status = "ignored", reason = "未处理", horizontal = false, first = false;
    let gateAt = 0, lineAt = 0, makeAt = 0;
    const started = Date.now();
    function stop(why, retry = false) {
      reason = why;
      status = retry ? "waiting" : "ignored";
      if (r) {
        if ((r.interactiveExit || r.disappearing) && /透明过渡结束|尚未附着窗口|视图隐藏/.test(why)) markRetired(root);
        remove(r);
      }
      if (retry && allowPrepare && !fromRetry) schedulePending(root);
      else if (!retry) cancelPending(root);
      return status;
    }
    try {
      r = record(root);
      first = !r;
      if (!enabled) return stop("关闭");
      const window = root.window();
      horizontal = landscape(window);
      if (!horizontal) return stop("非横屏");
      if (!unlocked()) {
        report("无法确认设备已解锁，保留原样");
        return stop("锁屏状态");
      }
      const context = bannerContext(root);
      // Do not keep suppressing any explicitly native context during transition.
      if (context.excluded || get(context.controller, "isExpanded") || get(root, "isExpanded")) return stop("通知列表或展开");
      const vc = context.vc;
      const req = get(context.controller, "notificationRequest");
      const id = get(req, "sectionIdentifier");
      if (id === "com.apple.mobiletimer" || get(req, "isCritical")) return stop("原生特殊通知");
      if (!window) {
        if (r && !get(r.lastVC, "isExpanded") && holdExit(r, true)) {
          reason = "退场暂时脱离窗口，保留层压制"; status = "holding"; return status;
        }
        return stop("尚未附着窗口", !r && allowPrepare);
      }
      if (!vc) {
        // Do not draw new text in an unconfirmed host. Keep only the old stock
        // mute briefly (and clear our copy) to cover native transition/reparent.
        if (r && !get(r.lastVC, "isExpanded") && !presentationGone(root, window) && holdExit(r, true)) {
          reason = "过渡宿主暂失，保留层压制"; status = "holding"; return status;
        }
        report("未确认横幅宿主，保留原样");
        return stop("宿主未就绪", !r && allowPrepare);
      }
      const visibility = windowVisibility(root, window);
      const preparing = visibility === "transparent";
      if (!r && preparing && source !== "viewWillAppear:" && [...retired].some(item => same(item.root, root)))
        return stop("已退场透明视图，不再预排版");
      if (!preparing || source === "viewWillAppear:") forgetRetired(root);
      if (visibility === "hidden") return stop("视图隐藏", !r && allowPrepare);
      // A prepared, never-shown card may wait for the entrance alpha to rise.
      // A previously visible card instead stays muted through the actual exit.
      if (preparing && !(r ? r.preparingUntil > Date.now() : allowPrepare)) {
        if (r && !r.preparingUntil) {
          const moving = activePan(r);
          if (moving || r.disappearing || r.transitionUntil > Date.now()) r.interactiveExit = true;
          const gone = presentationGone(root, window);
          // A model/presentation alpha of zero can occur mid-swipe while the
          // system is still dragging a snapshot. Until disappearance finishes,
          // never show the original full-size view again solely due to a timer.
          if (!gone || (r.interactiveExit && !r.didDisappear)) {
            const line = gone ? null : readLine(root, r.card, true);
            if (holdExit(r, !line, true, moving)) {
              reason = "退场透明过渡，等待实际结束"; status = "holding"; return status;
            }
          }
        }
        return stop("透明过渡结束");
      }
      const bounds = root.bounds();
      if (!(bounds[2] >= 140 && bounds[3] >= 24 && bounds[3] <= 190)) {
        if (r && bounds[3] <= 190 && (r.transitionUntil > Date.now() || presentationFading(root, window)) && !presentationGone(root, window) && holdExit(r, true)) {
          reason = "退场尺寸过渡"; status = "holding"; return status;
        }
        return stop("尺寸未就绪", !r && allowPrepare);
      }
      if (hasMask(root)) {
        // Do not remove the system mask; for an already displayed banner a
        // brief exit mask must not bring the large card back mid-transition.
        if (r && (r.transitionUntil > Date.now() || presentationFading(root, window)) && !presentationGone(root, window) && holdExit(r, !readLine(root, r.card, preparing))) {
          reason = "短暂退场蒙版"; status = "holding"; return status;
        }
        report("系统已设置蒙版，保留原样");
        return stop("蒙版", !r && allowPrepare);
      }
      gateAt = Date.now();
      const line = readLine(root, r && r.card, preparing);
      lineAt = Date.now();
      if (!line) {
        // Hidden/redacted content must revert immediately. If the visible
        // container has just lost its labels during disposal, temporarily keep
        // native stock muted, but hide the old copy, so neither flashes back.
        const content = get(root, "notificationContentView") || get(root, "_notificationContentView");
        if (r && content && visible(content) && !presentationGone(root, window) && holdExit(r, true)) {
          reason = "退场内容移除"; status = "holding"; return status;
        }
        report("未发现可见文字，保留原样");
        return stop("文本未就绪", !r && allowPrepare);
      }
      if (!r) {
        if (active.size >= 4) remove(active.values().next().value);
        r = makeRecord(root);
        if (preparing) { r.preparingUntil = Date.now() + 1500; report("首次显示前预排版"); }
        active.add(r);
        watch(r);
      }
      makeAt = Date.now();
      if (!preparing) r.preparingUntil = 0;
      const resumed = !!r.exitHoldUntil;
      r.exitHoldUntil = 0;
      r.longExit = false;
      // A will-disappear callback can arrive while the model alpha is still
      // fully visible. Do not wipe that marker until an actual reappearance.
      if (source === "viewWillAppear:" || (resumed && !r.disappearing && !activePan(r))) {
        r.interactiveExit = false;
        r.disappearing = false;
        r.didDisappear = false;
      }
      r.lastVC = vc;
      updateParents(r);
      draw(r, line, id, bounds);
      cancelPending(root);
      status = "ready";
      reason = preparing ? "预排版" : "已显示";
      return status;
    } catch (_) {
      status = "ignored";
      reason = "桥接异常，恢复原样";
      remove(r);
      cancelPending(root);
      report("当前系统视图不兼容，已恢复原样");
      return status;
    } finally {
      updating = false;
      const total = Date.now() - started;
      // Debug only, bounded, no names or message contents; record actual bridge
      // time rather than speculating whether rendering or gating caused delay.
      const transitioned = !first && status !== "ready" && r && r.lastTrace !== reason;
      if (r) r.lastTrace = reason;
      // Active transition logs remain visible even after initial retries filled
      // the ordinary trace budget. No copied content or identifiers logged.
      if (settings.debug && horizontal && ((traceCount < 80 && (first || total > 150)) || transitioned)) {
        traceCount++;
        const phases = gateAt ? " 判定=" + (gateAt-started) + "ms 读可见内容=" + ((lineAt || gateAt)-gateAt) +
          "ms 创建=" + ((makeAt || lineAt)-lineAt) + "ms 排版=" + (makeAt ? Date.now()-makeAt : 0) + "ms" : "";
        log("[横屏小横幅] 时序 " + source + " → " + reason + " 总=" + total + "ms" + phases + " t=" + (started-traceEpoch) + "ms");
      }
    }
  }

  // Touch highlight / dismissal may replace native sublayers or animations
  // after hit testing returns. Run a bounded, short burst on that one known
  // banner rather than changing any native gesture or globally hooking layers.
  function guardTransition(r) {
    if (r.dead || !enabled) return;
    r.transitionUntil = Date.now() + 750;
    if (r.burst) return;
    r.burst = true;
    const delays = [0.025, 0.055, 0.10, 0.18];
    let i = 0;
    function step() {
      if (r.dead || !enabled) { r.burst = false; return; }
      const status = refresh(r.root, false, "触摸/退场跟踪");
      // A native highlight can overwrite the existing paused opacity even
      // before presentation opacity reflects it. Reassert once on the burst.
      if (!r.dead && status === "ready" && i === 1) {
        try { suppressStock(r, true); } catch (_) {}
      }
      if (!r.dead && enabled && i < delays.length) after(delays[i++], step);
      else r.burst = false;
    }
    after(delays[i++], step);
  }
  // Keep the system's animations and recognizers while shrinking its hit area.
  function inside(view, orig, point, event) {
    const original = orig();
    if (!original || !enabled || !active.size) return original;
    try {
      let matched = false;
      for (const r of active) {
        if (!r.rect || !(same(view, r.root) || r.parents.some(p => same(view, p)))) continue;
        matched = true;
        if (r.blankWhileExiting) continue;
        const p = same(view, r.root) ? point : r.root.convertPoint_fromView_(point, view);
        const [x, y, w, h] = r.rect;
        if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return original;
        if (p[0] >= x && p[0] < x + w && p[1] >= y && p[1] < y + h) {
          if (event) guardTransition(r);
          return original;
        }
      }
      return matched ? false : original;
    } catch (_) { return original; }
  }

  // Only active banners need a fallback for rotation without another layout.
  // A one-shot timer stops retaining the UIView at most one tick after dismissal.
  function watch(r) {
    after(r.exitHoldUntil ? 0.10 : 0.35, () => {
      if (r.dead || !enabled) return;
      // Layout is not guaranteed on reuse, preview redaction or a change of
      // presentation. Revalidate an existing card (never scan all windows).
      // refresh() checks both hierarchies, locks, masks, expansion and visible
      // text, and draw() reuses the card and its unchanged geometry.
      try {
        // refresh revalidates changes to parent/window instead of revealing stock
        // just because UIKit temporarily reparents the already-known banner.
        refresh(r.root, false, "存续检查");
        if (!r.dead && enabled) watch(r);
      } catch (_) { remove(r); }
    });
  }
  function onLayout(root, orig, source) {
    orig();
    if (!enabled || updating) return;
    refresh(root, true, source);
  }
  function refreshActive() {
    for (const r of Array.from(active)) refresh(r.root);
  }
  function install(name, selector, fn) {
    try { return !!cls(name) && !!hook(name, selector, fn); } catch (_) { return false; }
  }
  if (!install(SHORT, "layoutSubviews", (root, orig) => onLayout(root, orig, "短横幅布局"))) {
    log("[横屏小横幅] 无法注册短通知布局，保留系统样式");
    return;
  }
  install(SHORT, "didMoveToWindow", (root, orig) => onLayout(root, orig, "附着窗口"));
  // Prepare immediately after the will-appear / layout callback, even before
  // the ancestor's alpha rises. The did-appear hook is the final fallback.
  function controllerLayout(vc, orig, source) {
    orig();
    const root = get(vc, "viewForPreview") || get(vc, "viewIfLoaded");
    if (is(root, SHORT)) refresh(root, true, source);
  }
  for (const selector of ["viewWillAppear:", "viewDidLayoutSubviews", "viewDidAppear:"])
    install("NCNotificationShortLookViewController", selector, (vc, orig) => controllerLayout(vc, orig, selector));
  for (const selector of ["viewWillDisappear:", "viewDidDisappear:"]) {
    install("NCNotificationShortLookViewController", selector, (vc, orig) => {
      const root = get(vc, "viewForPreview") || get(vc, "viewIfLoaded");
      const r = root && record(root);
      orig();
      if (r && !r.dead) {
        if (selector === "viewWillDisappear:") { r.disappearing = true; r.didDisappear = false; }
        else r.didDisappear = true;
        guardTransition(r);
        refresh(root, false, selector);
      }
    });
  }
  const targets = [SHORT, ...hosts].filter(name => install(name, "pointInside:withEvent:", inside));
  function info() {
    report("iOS " + device.system + "，触摸适配 " + targets.join(", "));
  }
  onPrefs(() => {
    settings = options();
    warned.clear();
    traceCount = 0;
    info();
    refreshActive();
  });
  onSwitch(on => {
    enabled = !!on;
    if (!enabled) {
      pending.clear();
      retired.clear();
      for (const r of Array.from(active)) remove(r);
    } else {
      settings = options();
      for (const root of views(SHORT)) refresh(root);
    }
  });
  info();
})();
