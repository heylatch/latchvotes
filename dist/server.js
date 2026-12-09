var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/server/main.ts
var main_exports = {};
__export(main_exports, {
  REWARD_EVENT: () => REWARD_EVENT,
  check: () => check,
  claim: () => claim
});
module.exports = __toCommonJS(main_exports);
var import_node_fs = require("node:fs");
var import_node_path = require("node:path");
var RESOURCE = "latchVotes";
var API = "https://api.heylatch.app/public/v1/metrics/votes";
var TAG = "[latchVotes]";
var REWARD_EVENT = "latchVotes:reward";
var NET = { open: "latchVotes:open", state: "latchVotes:state", action: "latchVotes:action" };
var DEFAULTS = {
  command: "vote",
  voteUrl: "https://heylatch.app/metrics",
  remindOnJoin: true,
  joinDelaySeconds: 30,
  askToVoteOnJoin: false,
  ui: true,
  serverName: "",
  reward: "",
  nameExport: "",
  trustNickname: false
};
var log = (text) => console.log(`${TAG} ${text}`);
var warn = (text) => console.warn(`${TAG} ${text}`);
var errText = (error) => error instanceof Error ? error.message : String(error);
function resourceRoot() {
  const candidates = [];
  if (typeof __dirname === "string") candidates.push((0, import_node_path.resolve)(__dirname, ".."));
  candidates.push((0, import_node_path.join)(process.cwd(), "resources", RESOURCE), process.cwd());
  for (const dir of candidates) {
    try {
      const pkg = JSON.parse((0, import_node_fs.readFileSync)((0, import_node_path.join)(dir, "package.json"), "utf8"));
      if (pkg.name === RESOURCE) return dir;
    } catch {
    }
  }
  return candidates[0];
}
var ROOT = resourceRoot();
var CONFIG_PATH = (0, import_node_path.join)(ROOT, "config.json");
function loadConfig() {
  if (!(0, import_node_fs.existsSync)(CONFIG_PATH)) {
    try {
      (0, import_node_fs.writeFileSync)(CONFIG_PATH, `${JSON.stringify(DEFAULTS, null, 2)}
`);
      log(`Created config.json. Set voteUrl to your server's latchMetrics page.`);
    } catch (error) {
      warn(`Couldn't create config.json: ${errText(error)}`);
    }
    return { ...DEFAULTS };
  }
  try {
    const raw = JSON.parse((0, import_node_fs.readFileSync)(CONFIG_PATH, "utf8").replace(/^﻿/, ""));
    return {
      command: typeof raw.command === "string" && /^[a-z0-9_]{1,24}$/i.test(raw.command) ? raw.command.toLowerCase() : DEFAULTS.command,
      voteUrl: typeof raw.voteUrl === "string" && raw.voteUrl.startsWith("http") ? raw.voteUrl : DEFAULTS.voteUrl,
      remindOnJoin: raw.remindOnJoin !== false,
      joinDelaySeconds: Math.min(600, Math.max(0, Number(raw.joinDelaySeconds ?? DEFAULTS.joinDelaySeconds) || 0)),
      askToVoteOnJoin: raw.askToVoteOnJoin === true,
      ui: raw.ui !== false,
      serverName: typeof raw.serverName === "string" ? raw.serverName.trim().slice(0, 48) : "",
      reward: typeof raw.reward === "string" ? raw.reward.trim().slice(0, 80) : "",
      nameExport: typeof raw.nameExport === "string" && /^[\w-]+\.[\w-]+$/.test(raw.nameExport.trim()) ? raw.nameExport.trim() : "",
      trustNickname: raw.trustNickname === true
    };
  } catch (error) {
    warn(`config.json is not valid JSON, using defaults: ${errText(error)}`);
    return { ...DEFAULTS };
  }
}
var config = loadConfig();
var KEY = (process.env.LATCH_VOTE_KEY ?? "").trim();
if (!KEY) warn("LATCH_VOTE_KEY is not set. Add it to server.env (get it from the owner panel on your latchMetrics page). /vote is off until then.");
else if (!KEY.startsWith("lmv_")) warn("LATCH_VOTE_KEY should start with lmv_. Copy it again from your latchMetrics page.");
var VoteApiError = class extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
};
async function call(path, init = {}) {
  if (!KEY) throw new VoteApiError("LATCH_VOTE_KEY is not set", 0);
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", ...init.headers ?? {} },
    signal: AbortSignal.timeout(8e3)
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new VoteApiError(body?.error?.code ?? `HTTP ${res.status}`, res.status);
  }
  return await res.json();
}
var check = (name) => call(`/check?player=${encodeURIComponent(name)}`);
var claim = (name) => call("/claim", { method: "POST", body: JSON.stringify({ player: name }) });
var isPlayer = (v) => !!v && typeof v.id === "number";
var nickname = (player) => {
  try {
    return String(player.nickname ?? "").trim();
  } catch {
    return "";
  }
};
var resolver = null;
var exportWarned = false;
function configuredResolver() {
  if (resolver) return resolver;
  if (!config.nameExport) return null;
  const [res, name] = config.nameExport.split(".");
  try {
    const fn = Exports.get(res, name);
    if (typeof fn === "function") return fn;
  } catch {
  }
  if (!exportWarned) {
    exportWarned = true;
    warn(`nameExport "${config.nameExport}" is not a function yet. Make sure the resource "${res}" is running and registers "${name}". Rewards wait until it does.`);
  }
  return null;
}
async function whoIs(player) {
  const fn = configuredResolver();
  if (fn) {
    try {
      const value = await Promise.race([
        Promise.resolve(fn(player)),
        new Promise((_, reject) => setTimeout(() => reject(new Error("the name resolver took longer than 3 seconds")), 3e3))
      ]);
      const name = typeof value === "string" ? value.trim().slice(0, 64) : "";
      return name ? { name } : { signin: true };
    } catch (error) {
      warn(`Name resolver failed: ${errText(error)}`);
      return { signin: true };
    }
  }
  if (config.nameExport) return { setup: true };
  if (config.trustNickname) {
    const name = nickname(player);
    return name ? { name } : { signin: true };
  }
  return { setup: true };
}
var tell = (player, text) => {
  try {
    Chat.sendToPlayer(player, text, { author: "Votes" });
  } catch {
  }
};
var until = (iso) => {
  if (!iso) return "later";
  const mins = Math.max(1, Math.round((Date.parse(iso) - Date.now()) / 6e4));
  return mins >= 60 ? `in ${Math.round(mins / 60)}h` : `in ${mins} min`;
};
var PAGE = `fw://resources/${(0, import_node_path.basename)(ROOT)}/web/index.html`;
var send = (player, event, payload) => {
  try {
    player.emit(event, JSON.stringify(payload));
  } catch {
  }
};
var ago = (iso) => iso ? Math.max(0, Date.now() - Date.parse(iso)) : null;
var left = (iso) => iso ? Math.max(0, Date.parse(iso) - Date.now()) : null;
var cards = /* @__PURE__ */ new Map();
var baseCard = (player) => ({
  status: KEY ? "loading" : "off",
  name: "",
  serverName: config.serverName,
  voteUrl: config.voteUrl,
  reward: config.reward,
  command: config.command,
  votedAgoMs: null,
  nextVoteMs: null,
  error: null,
  busy: false
});
function update(player, patch) {
  if (!cards.has(player.id)) return;
  const card = { ...cards.get(player.id), ...patch };
  cards.set(player.id, card);
  send(player, NET.state, card);
}
function failText(error) {
  const status = error instanceof VoteApiError ? error.status : 0;
  if (status === 401) warn("Latch rejected LATCH_VOTE_KEY. Create a new key on your latchMetrics page.");
  else warn(`Vote check failed: ${errText(error)}`);
  return "Votes could not be checked right now. Try again in a minute.";
}
var busy = /* @__PURE__ */ new Set();
var lastUse = /* @__PURE__ */ new Map();
function take(player, gapMs) {
  const now = Date.now();
  if (busy.has(player.id) || now - (lastUse.get(player.id) ?? 0) < gapMs) return false;
  busy.add(player.id);
  lastUse.set(player.id, now);
  return true;
}
var retries = /* @__PURE__ */ new Map();
async function refresh(player) {
  if (!KEY) return update(player, { status: "off" });
  if (!take(player, 3e3)) {
    if (!busy.has(player.id) && !retries.has(player.id)) {
      const wait = Math.max(0, 3e3 - (Date.now() - (lastUse.get(player.id) ?? 0)));
      update(player, { busy: true });
      retries.set(
        player.id,
        setTimeout(() => {
          retries.delete(player.id);
          if (cards.has(player.id)) void refresh(player);
        }, wait)
      );
    }
    return;
  }
  update(player, { busy: true, error: null });
  try {
    const who = await whoIs(player);
    if ("setup" in who) return update(player, { status: "off", busy: false });
    if ("signin" in who) return update(player, { status: "signin", busy: false });
    const name = who.name;
    update(player, { name });
    const s = await check(name);
    update(player, {
      status: !s.voted ? "vote" : s.claimed ? "claimed" : "ready",
      votedAgoMs: ago(s.votedAt),
      nextVoteMs: left(s.claimed ? s.claimableAt ?? s.nextVoteAt : s.nextVoteAt),
      busy: false
    });
  } catch (error) {
    update(player, { status: "error", error: error instanceof VoteApiError ? failText(error) : errText(error), busy: false });
  } finally {
    busy.delete(player.id);
  }
}
async function claimFor(player) {
  if (!KEY) return update(player, { status: "off" });
  if (!take(player, 1e3)) return;
  update(player, { busy: true, error: null });
  let recheck = false;
  try {
    const who = await whoIs(player);
    if ("setup" in who) return update(player, { status: "off", busy: false });
    if ("signin" in who) return update(player, { status: "signin", busy: false });
    const name = who.name;
    const result = await claim(name);
    if (!result.claimed) {
      recheck = true;
      return;
    }
    const event = { player, name, votedAt: result.votedAt ?? null };
    log(`Vote reward for #${player.id} ${name}`);
    void Events.emit(REWARD_EVENT, event);
    const s = await check(name).catch(() => null);
    update(player, { status: "rewarded", votedAgoMs: ago(result.votedAt), nextVoteMs: left(s?.nextVoteAt), busy: false });
  } catch (error) {
    update(player, { status: "error", error: failText(error), busy: false });
  } finally {
    busy.delete(player.id);
    if (recheck) {
      lastUse.delete(player.id);
      void refresh(player);
    }
  }
}
function openCard(player) {
  const card = baseCard(player);
  cards.set(player.id, card);
  send(player, NET.open, { page: PAGE, state: card });
  lastUse.delete(player.id);
  void refresh(player);
}
Events.onClient(NET.action, (player, raw) => {
  if (!isPlayer(player) || !cards.has(player.id)) return;
  let action = "";
  try {
    const msg = typeof raw === "string" ? JSON.parse(raw) : raw;
    action = String(msg?.action ?? "");
  } catch {
  }
  if (action === "check") void refresh(player);
  else if (action === "claim") void claimFor(player);
  else if (action === "close") cards.delete(player.id);
});
async function chatVote(player) {
  if (!KEY) return tell(player, "Vote rewards are not set up on this server yet.");
  if (!take(player, 1e4)) return;
  try {
    const who = await whoIs(player);
    if ("setup" in who) return tell(player, "Vote rewards are not set up on this server yet.");
    if ("signin" in who) return tell(player, `Sign in to your account on this server first, then type /${config.command} again.`);
    const name = who.name;
    const state = await check(name);
    if (!state.voted) {
      return tell(player, `Vote for us at ${config.voteUrl} and enter "${name}" as your name, then type /${config.command} again.`);
    }
    if (state.claimed) return tell(player, `You already got a reward today. Try again ${until(state.claimableAt ?? state.nextVoteAt)}.`);
    const result = await claim(name);
    if (!result.claimed) {
      return tell(player, result.reason === "alreadyClaimed" ? "This vote was already rewarded." : `No vote found for "${name}". Vote at ${config.voteUrl}.`);
    }
    const event = { player, name, votedAt: result.votedAt ?? state.votedAt };
    log(`Vote reward for #${player.id} ${name}`);
    void Events.emit(REWARD_EVENT, event);
    tell(player, "Thanks for voting. Your reward is on its way.");
  } catch (error) {
    tell(player, failText(error));
  } finally {
    busy.delete(player.id);
  }
}
Events.on("chatCommand", (...args) => {
  const [player, , command] = args;
  if (!isPlayer(player) || String(command).toLowerCase() !== config.command) return;
  if (config.ui) openCard(player);
  else void chatVote(player);
});
Events.on("playerConnect", (...args) => {
  const [player] = args;
  if (!KEY || !isPlayer(player) || !config.remindOnJoin && !config.askToVoteOnJoin) return;
  setTimeout(async () => {
    try {
      const who = await whoIs(player);
      if (!("name" in who)) return;
      const state = await check(who.name);
      if (state.voted && !state.claimed && config.remindOnJoin) tell(player, `You have a vote reward waiting. Type /${config.command} to get it.`);
      else if (!state.voted && config.askToVoteOnJoin) tell(player, `Enjoying the server? Vote for us at ${config.voteUrl} and type /${config.command} for a reward.`);
    } catch {
    }
  }, config.joinDelaySeconds * 1e3);
});
Events.on("playerDisconnected", (...args) => {
  const [player] = args;
  if (!isPlayer(player)) return;
  busy.delete(player.id);
  lastUse.delete(player.id);
  cards.delete(player.id);
  clearTimeout(retries.get(player.id));
  retries.delete(player.id);
});
Events.on("consoleCommand", (...args) => {
  const [command, rest] = args;
  if (String(command).toLowerCase() !== "latchvotes") return;
  const name = (Array.isArray(rest) ? rest.map(String).join(" ") : "").trim();
  if (!KEY) return log("LATCH_VOTE_KEY is not set");
  if (!name) return log(`Key set (${KEY.slice(0, 8)}...). Command: /${config.command}. Vote page: ${config.voteUrl}. Check a name: latchvotes <name>`);
  check(name).then((s) => log(`${name}: ${s.voted ? `voted ${s.votedAt}, ${s.claimed ? "rewarded" : "not rewarded yet"}` : "no vote in the last 24 hours"}`)).catch((error) => log(`Check failed: ${errText(error)}`));
});
Exports.register("check", (name) => check(String(name)));
Exports.register("claim", (name) => claim(String(name)));
Exports.register("voteUrl", () => config.voteUrl);
Exports.register("setNameResolver", (fn) => {
  if (fn !== null && typeof fn !== "function") return warn("setNameResolver needs a function (or null to remove it).");
  resolver = fn ?? null;
  log(resolver ? "Name resolver set. Rewards use verified names." : "Name resolver removed.");
});
if (KEY && !config.nameExport) {
  setTimeout(() => {
    if (resolver) return;
    if (config.trustNickname) {
      warn("*** trustNickname is on: rewards go by nickname, and anyone can join under another player's nickname to take their reward. Use a name resolver instead (see the README). ***");
    } else {
      warn("*** Vote rewards are off: no name resolver is set. Call setNameResolver or set nameExport in config.json (see the README). ***");
    }
  }, 15e3);
}
log(`Ready. Players type /${config.command}${config.ui ? " to open the vote card" : ""}; rewards fire the "${REWARD_EVENT}" event.`);
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  REWARD_EVENT,
  check,
  claim
});
