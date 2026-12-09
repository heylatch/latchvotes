(() => {
  // src/client/main.ts
  var RESOURCE = "latchVotes";
  var NET = { open: "latchVotes:open", state: "latchVotes:state", action: "latchVotes:action" };
  var PAGE = { state: "latchVotes:state", action: "latchVotes:action" };
  var MENU_RELEASE_MS = 400;
  var warn = (text) => console.warn(`[${RESOURCE}] ${text}`);
  var parse = (raw) => {
    try {
      return typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
      return void 0;
    }
  };
  function step(name, work) {
    try {
      work();
    } catch (error) {
      warn(`${name} failed: ${String(error)}`);
    }
  }
  var view = -1;
  var pageUrl = "";
  var pageReady = false;
  var open = false;
  var locked = false;
  var state = null;
  var menuRelease = null;
  var push = () => {
    if (open && view >= 0 && pageReady && state) step("page state", () => Web.emit(view, PAGE.state, state));
  };
  function ensureView() {
    if (view >= 0) return true;
    if (!pageUrl) return false;
    try {
      view = Web.createView(pageUrl, { visible: true, focus: false, zIndex: 60 });
    } catch (error) {
      view = -1;
      warn(`vote card could not be created: ${String(error)}`);
      return false;
    }
    pageReady = false;
    Web.on(view, PAGE.action, (raw) => onPage(parse(raw)));
    return true;
  }
  function holdMenu(on) {
    if (menuRelease) clearTimeout(menuRelease);
    menuRelease = null;
    if (on) return step("pause menu hold", () => Game.setPauseMenuEnabled(false));
    menuRelease = setTimeout(() => {
      menuRelease = null;
      step("pause menu release", () => Game.setPauseMenuEnabled(true));
    }, MENU_RELEASE_MS);
  }
  function setFocus(on) {
    if (view >= 0) step("focus", () => Web.focusView(view, on));
    if (on !== locked) {
      locked = on;
      step("controls", () => Game.lockControls(on));
    }
  }
  function show() {
    if (!ensureView()) return Game.notify("[Votes] The vote card could not be opened. Type /vote again in a moment.");
    if (!open) {
      open = true;
      step("show page", () => Web.showView(view));
      setFocus(true);
      holdMenu(true);
    }
    push();
  }
  function hide(tellServer) {
    if (!open) return;
    open = false;
    setFocus(false);
    if (view >= 0) step("hide page", () => Web.hideView(view));
    holdMenu(false);
    if (tellServer) Events.emitServer(NET.action, JSON.stringify({ action: "close" }));
  }
  function onPage(msg) {
    if (!msg || typeof msg.action !== "string") return;
    if (msg.action === "ready") {
      pageReady = true;
      return push();
    }
    if (!open) return;
    if (msg.action === "close") return hide(true);
    if (msg.action === "check" || msg.action === "claim") Events.emitServer(NET.action, JSON.stringify({ action: msg.action }));
  }
  Events.on(NET.open, (raw) => {
    const o = parse(raw);
    if (!o) return;
    if (typeof o.page === "string" && o.page.startsWith("fw://resources/")) pageUrl = o.page;
    state = o.state ?? null;
    show();
  });
  Events.on(NET.state, (raw) => {
    const s = parse(raw);
    if (!s) return;
    state = s;
    push();
  });
  try {
    Events.on("resourceStop", (...args) => {
      if (args[0] && args[0] !== RESOURCE) return;
      hide(false);
      if (menuRelease) clearTimeout(menuRelease);
      step("pause menu release", () => Game.setPauseMenuEnabled(true));
    });
  } catch {
  }
})();
