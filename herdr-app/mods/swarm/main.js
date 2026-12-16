// Herdr Swarm: Antigravity-style heterogeneous multi-agent swarm panel.
// 4-tab layout: Overview (Goal / Tasks / Threads / The team), Board (Search + Rich Feed + Composer),
// Members (Heterogeneous CLI Engines + Worktree Handoffs + Hot-Swap), Graph (Hive Honeycomb + Mentions + Replay).
import { View, div, svg, image, PathBuilder } from "gpui-kit";
import {
  h_flex,
  v_flex,
  InputState,
  Input,
  TextareaState,
  Textarea,
  TextView,
  ScrollHandle,
  SliderState,
  Slider,
  SliderTrack,
  SliderIndicator,
  SliderThumb,
} from "gpui-base";
import {
  spaces,
  agents as liveAgents,
  panes,
  terminals,
  theme,
  exec,
  home,
  appHome,
  checking,
  run,
  layout,
  window as herdrWindow,
  props,
  closeOverlay,
  nextCommand,
  watchFolder,
  settings,
} from "herdr";

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

const DEFAULT_AGENTS = [
  { key: "claude", label: "Claude Code", icon: "icons/claude.svg", tint: false, installed: true },
  { key: "antigravity", label: "Antigravity", icon: "icons/antigravity.svg", tint: false, installed: true },
  { key: "pi", label: "Pi", icon: "icons/pi.svg", tint: true, installed: true },
  { key: "codex", label: "Codex", icon: "icons/codex.svg", tint: false, installed: false },
  { key: "cursor", label: "Cursor", icon: "icons/cursor.svg", tint: true, installed: false },
  { key: "omp", label: "oh-my-pi", icon: "icons/omp.svg", tint: true, installed: false },
  { key: "grok", label: "Grok", icon: "icons/grok.svg", tint: true, installed: false },
];

const ROLE_LABELS = {
  coordinator: "Coordinator",
  worker: "Worker",
  verifier: "Verifier",
  monitor: "Monitor",
};

const WORKER_TONES = ["blue", "emerald", "violet", "amber"];

function hashString(str) {
  let h = 2166136261;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function workerTone(member) {
  if (!member) return "blue";
  if (member.role === "verifier") return "blue";
  if (member.role === "monitor") return "amber";
  return WORKER_TONES[hashString(member.name) % WORKER_TONES.length];
}

function memberAvatarPath(member, muted = false) {
  if (member?.role === "coordinator" || member?.name === "coordinator") {
    return "mods/swarm/avatar-queen.svg";
  }
  if (muted || member?.lifecycle === "killed") {
    return "mods/swarm/avatar-worker-muted.svg";
  }
  return `mods/swarm/avatar-worker-${workerTone(member)}.svg`;
}

function memberBeePath(member, muted = false) {
  if (member?.role === "coordinator" || member?.name === "coordinator") {
    return "mods/swarm/bee-queen.svg";
  }
  if (muted) {
    return "mods/swarm/bee-worker-muted.svg";
  }
  return `mods/swarm/bee-worker-${workerTone(member)}.svg`;
}

function agentIcon(meta, size, color) {
  if (!meta?.icon) return null;
  return meta.tint
    ? svg(meta.icon).size(size).flex_none().text_color(color)
    : image(meta.icon).w(size).h(size).flex_none();
}

function isDarkHex(hex) {
  if (typeof hex !== "string" || !hex.startsWith("#") || hex.length < 7) return true;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return true;
  return 0.299 * r + 0.587 * g + 0.114 * b < 132;
}

function buildPalette(t) {
  const dark = isDarkHex(t.background || t.surface);
  if (dark) {
    return {
      dark: true,
      bg: "#0b0c0e",
      card: "#121417",
      cardRaised: "#181b20",
      cardHover: "#1a1e24",
      inputBg: "#14161b",
      border: "#23262e",
      borderSubtle: "#1b1e25",
      fg: "#f3f4f6",
      body: "#d4d8e1",
      muted: "#8f96a3",
      dim: "#68707d",
      green: "#77be6b",
      greenSoft: "#1c2d1f",
      greenHexFill: "#161b17",
      blue: "#5b8ef0",
      blueSoft: "#182236",
      blueHexFill: "#161a23",
      amber: "#eab308",
      amberSoft: "#2b2312",
      amberHexFill: "#201c14",
      danger: t.blocked || "#f87171",
      hexFillIdle: "#15171a",
      hexBorderIdle: "#303540",
      pillBg: "#1e222b",
      pillText: "#e5e7eb",
      trackBg: "#2a2e38",
      trackFill: "#e5e7eb",
      solid: "#f3f4f6",
      solidFg: "#0b0c0e",
      accent: t.accent || "#5b8ef0",
      working: t.working || "#5b8ef0",
    };
  }
  return {
    dark: false,
    bg: t.background || "#f8fafc",
    card: t.surface || "#ffffff",
    cardRaised: t.raised || "#f1f5f9",
    cardHover: t.hover || "#e2e8f0",
    inputBg: t.background || "#ffffff",
    border: t.border || "#cbd5e1",
    borderSubtle: t.border || "#e2e8f0",
    fg: t.foreground || "#0f172a",
    body: t.foreground || "#1e293b",
    muted: t.muted || "#64748b",
    dim: t.dim || "#94a3b8",
    green: "#16a34a",
    greenSoft: "#dcfce7",
    greenHexFill: "#f0fdf4",
    blue: "#2563eb",
    blueSoft: "#dbeafe",
    blueHexFill: "#eff6ff",
    amber: "#d97706",
    amberSoft: "#fef3c7",
    amberHexFill: "#fffbeb",
    danger: t.blocked || "#dc2626",
    hexFillIdle: "#f1f5f9",
    hexBorderIdle: "#cbd5e1",
    pillBg: "#e2e8f0",
    pillText: "#0f172a",
    trackBg: "#cbd5e1",
    trackFill: "#0f172a",
    solid: t.solid || "#0f172a",
    solidFg: t.solid_foreground || "#ffffff",
    accent: t.accent || "#2563eb",
    working: t.working || "#2563eb",
  };
}

function formatBoardTimestamp(epochSeconds) {
  if (!Number.isFinite(epochSeconds) || epochSeconds <= 0) return "";
  const d = new Date(epochSeconds * 1000);
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${m}月${day}日 ${hh}:${mm}`;
}

function formatDurationSpan(posts) {
  if (!posts || posts.length < 2) return "just now";
  const first = Number(posts[0]?.created_at || 0);
  const last = Number(posts[posts.length - 1]?.created_at || 0);
  const secs = Math.max(0, Math.round(last - first));
  if (secs < 60) return `over ${Math.max(1, secs)}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `over ${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  return remM > 0 ? `over ${hrs}h ${remM}m` : `over ${hrs}h`;
}

function activeSpaceFolder(space, allPanes) {
  if (!space) return null;
  const tabIds = new Set((space.tabs ?? []).map(c => c.id));
  return allPanes.find(p => tabIds.has(p.tab) && p.cwd)?.cwd || space.folder || null;
}

function truncateText(text, maxLen) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  if (s.length <= maxLen) return s;
  return s.slice(0, Math.max(1, maxLen - 1)).trimEnd() + "…";
}

function splitGoalHeadline(title, goal) {
  const g = String(goal || "").trim();
  const t = String(title || "").trim();
  if (!g) return { headline: t || "Swarm Goal", subline: "" };
  const lines = g.split(/\n+/).map(l => l.trim()).filter(Boolean);
  if (lines.length >= 2) {
    return { headline: lines[0], subline: lines.slice(1).join(" ") };
  }
  // Split only on true sentence endings (Chinese period or English period+space), never arbitrary mid-sentence spaces
  const m = g.match(/^([^。.!?\n]{8,100}[。!?]|[^.\n]{8,100}\.(?=\s))\s+(.+)$/);
  if (m) {
    return { headline: m[1].trim(), subline: m[2].trim() };
  }
  if (t && t.toLowerCase() !== g.toLowerCase()) {
    return { headline: t, subline: g };
  }
  return { headline: g, subline: "" };
}

// Highlight @mentions and #seq tokens cleanly in Board Markdown without touching existing code blocks/spans
function enhanceBoardMarkdown(raw) {
  const text = String(raw || "");
  if (!text) return "";
  const parts = text.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part; // preserve code blocks & inline code verbatim
      return part
        .replace(/(^|[\s(（\[])(@[a-zA-Z0-9][a-zA-Z0-9_-]{0,30})\b/g, "$1**`$2`**")
        .replace(/(^|[\s(（\[])(#[0-9]{1,5})\b/g, "$1`$2`");
    })
    .join("");
}

function paintPath(path, color) {
  const w = globalThis.window;
  if (w && typeof w.paint_path === "function" && path) {
    return w.paint_path(path, color);
  }
  return null;
}

function hexPolygonPoints(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i; // Flat-top hexagon (0°, 60°, 120°, 180°, 240°, 300°)
    pts.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle)]);
  }
  return pts;
}

function buildPolygonFill(pts) {
  if (!PathBuilder || typeof PathBuilder.fill !== "function") return null;
  return PathBuilder.fill().add_polygon(pts, true).build();
}

function buildPolygonStroke(pts, width) {
  if (!PathBuilder || typeof PathBuilder.stroke !== "function") return null;
  return PathBuilder.stroke(width).add_polygon(pts, true).build();
}

function buildArrowPaths(x1, y1, x2, y2, width, dashed = false, headLen = 8, curveOffset = 0) {
  if (!PathBuilder || typeof PathBuilder.stroke !== "function") return { line: null, head: null };
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const nx = -uy;
  const ny = ux;

  const lineBuilder = PathBuilder.stroke(width);
  if (dashed && typeof lineBuilder.dash_array === "function") {
    lineBuilder.dash_array([5, 4]);
  }
  const mx = (x1 + x2) / 2 + nx * curveOffset;
  const my = (y1 + y2) / 2 + ny * curveOffset;

  let tx = ux;
  let ty = uy;
  if (Math.abs(curveOffset) > 0.5) {
    lineBuilder.move_to(x1, y1).curve_to(x2, y2, mx, my);
    const tdx = x2 - mx;
    const tdy = y2 - my;
    const tdist = Math.hypot(tdx, tdy) || 1;
    tx = tdx / tdist;
    ty = tdy / tdist;
  } else {
    lineBuilder.move_to(x1, y1).line_to(x2, y2);
  }
  const line = lineBuilder.build();

  const px = -ty;
  const py = tx;
  const baseX = x2 - tx * headLen;
  const baseY = y2 - ty * headLen;
  const wing = headLen * 0.52;
  const head = buildPolygonFill([
    [x2, y2],
    [baseX + px * wing, baseY + py * wing],
    [baseX - px * wing, baseY - py * wing],
  ]);
  return { line, head };
}

function seqToSliderVal(seq, maxSeq) {
  if (!maxSeq || maxSeq <= 1 || seq === null) return 1000;
  const clamped = Math.max(1, Math.min(maxSeq, seq));
  return Math.round(((clamped - 1) / (maxSeq - 1)) * 1000);
}

function sliderValToSeq(val, maxSeq) {
  const num = Array.isArray(val) ? Number(val[0]) : Number(val);
  if (!maxSeq || maxSeq <= 1 || !Number.isFinite(num) || num >= 995) return null;
  const seq = Math.round(1 + (Math.max(0, Math.min(1000, num)) / 1000) * (maxSeq - 1));
  return seq >= maxSeq ? null : Math.max(1, seq);
}

export default class SwarmPanel extends View {
  init(initialProps, cx) {
    const p = initialProps ?? props() ?? {};
    this.python = p.python || "python3";
    this.overlayId = p.overlay || null;
    this.width = this.overlayId ? 780 : 420;
    this.tab = p.tab || "overview"; // "overview" | "board" | "members" | "graph"
    this.graphMode = "hive"; // "hive" | "mentions"
    this.drawer = null; // null | "new-swarm" | "add-member" | "steer" | "switch" | "diff" | "docs"

    this.swarms = [];
    this.selectedSwarmId = p.swarm || "";
    this.detail = null;
    this.knownAgents = DEFAULT_AGENTS;
    this.spaceId = "";
    this.busy = false;
    this.error = "";
    this.notice = "";

    // Overview interactive state
    this.tasksExpanded = false;
    this.expandedThreads = new Set();

    // Board interactive state
    this.follow = true;
    this.memberFilter = "";
    this.searchQuery = "";
    this.showFilterBar = false;
    this.kindFilter = "all"; // "all" | "done" | "brief"
    this.selectedPostSeq = 0;
    this.expandedPosts = new Set();

    // Members interactive state
    this.foldedRetired = true;
    this.hoveredMember = null;
    this.steerTarget = "";
    this.switchTarget = "";
    this.switchAgent = "antigravity";

    // Graph & Replay state
    this.replaySeq = null; // null = Live
    this.replayPlaying = false;
    this.replayPacing = "even"; // "even" | "realtime"
    this.replaySpeed = 1; // 0.5 | 1 | 2 | 4
    this.playbackTask = null;
    this.selectedHexId = "";

    // Docs drawer state (.herdr-swarm/ worktree handoffs)
    this.activeDocTab = "CONTEXT.md";

    // Form fields
    this.coordMode = "existing"; // "existing" | "spawn" | "human"
    this.coordAddress = "";
    this.coordAgent = "claude";
    this.newMemberRole = "worker";
    this.newMemberAgent = "claude";
    this.newMemberWorkspace = "worktree";
    this.newMemberCount = 1;
    this.cleanupWorktreeOnKill = true;

    this.inputFocused = false;
    this.boardScroll = ScrollHandle.new();
    this.handle = cx.focus_handle();

    // Retained slider state for Graph timeline scrubbing
    this.replaySlider = SliderState.new({ min: 0, max: 1000, step: 1, value: 1000 });
    this.replaySlider.on("change", (val, cx) => {
      const posts = this.detail?.posts ?? [];
      const maxSeq = posts.length ? posts[posts.length - 1].seq : 0;
      this.stopPlayback();
      this.replaySeq = sliderValToSeq(val, maxSeq);
      cx.notify();
    });

    // Retained inputs
    this.searchInput = InputState.new({ placeholder: "Search" });
    this.searchInput.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.searchInput.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.searchInput.on("change", (_e, cx) => {
      this.searchQuery = this.searchInput.value();
      cx.notify();
    });

    this.postInput = InputState.new({ placeholder: "Post to shared board (use @coordinator / @all to wake)…" });
    this.postInput.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.postInput.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.postInput.on("submit", (_e, cx) => this.submitBoardPost(cx));

    this.swarmTitleInput = InputState.new({ placeholder: "Swarm title (e.g., API Auth & Test Refactor)" });
    this.swarmTitleInput.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.swarmTitleInput.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });

    this.swarmGoalInput = TextareaState.new({
      placeholder: "Describe the overall goal, module boundaries, and verification gate…",
      rows: 4,
    });
    this.swarmGoalInput.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.swarmGoalInput.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });

    this.memberNameInput = InputState.new({ placeholder: "Member handle (e.g., auth-api, verifier)" });
    this.memberNameInput.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.memberNameInput.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });

    this.memberThreadInput = InputState.new({ placeholder: "Optional Thread group (e.g., Final release verification gate)" });
    this.memberThreadInput.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.memberThreadInput.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });

    this.memberModelInput = InputState.new({ placeholder: "Optional model override (leave blank for default)" });
    this.memberModelInput.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.memberModelInput.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });

    this.memberBriefInput = TextareaState.new({
      placeholder: "Public assignment brief (owned files, constraints, verification gate, and who to @mention when done)…",
      rows: 4,
    });
    this.memberBriefInput.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.memberBriefInput.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });

    this.steerInput = InputState.new({ placeholder: "Direct 1-on-1 message to member terminal (off-board)…" });
    this.steerInput.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.steerInput.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.steerInput.on("submit", (_e, cx) => this.submitSteer(cx));

    this.switchModelInput = InputState.new({ placeholder: "Optional new model override (leave blank for default)" });
    this.switchModelInput.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.switchModelInput.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.switchModelInput.on("submit", (_e, cx) => this.submitSwitchEngine(cx));

    this.docAppendInput = InputState.new({ placeholder: "Append note, decision, or handoff checkpoint to .herdr-swarm/…" });
    this.docAppendInput.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.docAppendInput.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.docAppendInput.on("submit", (_e, cx) => this.submitDocAppend(cx));

    this.watchHandle = null;
    this.watching = false;

    if (checking()) return;

    this.refresh(cx, true);
    this.startEventWatch(cx);

    cx.spawn(async cx => {
      for (;;) {
        const cmd = await nextCommand();
        if (cmd === "focus") {
          this.handle.focus();
          cx.notify();
        } else if (cmd === "toggle" || cmd === "collapse" || cmd === "expand") {
          this.toggleSidePanel(cmd, cx);
        } else if (cmd === "board") {
          run("mod.open", { name: "swarm" });
        } else if (cmd === "board-tab") {
          this.tab = "board";
          this.drawer = null;
          cx.notify();
        } else if (cmd === "mentions") {
          this.tab = "graph";
          this.graphMode = "mentions";
          this.drawer = null;
          cx.notify();
        } else if (cmd === "hive") {
          this.tab = "graph";
          this.graphMode = "hive";
          this.drawer = null;
          cx.notify();
        } else if (cmd === "docs") {
          this.drawer = "docs";
          cx.notify();
        } else if (cmd === "overview" || cmd === "members" || cmd === "graph") {
          this.tab = cmd;
          this.drawer = null;
          cx.notify();
        }
      }
    });

    cx.timer.every(5000, cx => {
      if (herdrWindow()?.visible === false) return;
      if (!this.isPanelShown()) return;
      if (!this.busy) this.refresh(cx, true);
    });
  }

  async close() {
    this.stopPlayback();
    if (this.watchHandle) {
      this.watchHandle.cancel();
      this.watchHandle = null;
    }
  }

  stopPlayback() {
    this.replayPlaying = false;
    if (this.playbackTask && typeof this.playbackTask.cancel === "function") {
      this.playbackTask.cancel();
    }
    this.playbackTask = null;
  }

  syncSliderToReplay() {
    const posts = this.detail?.posts ?? [];
    const maxSeq = posts.length ? posts[posts.length - 1].seq : 0;
    this.replaySlider.set_value(seqToSliderVal(this.replaySeq, maxSeq));
  }

  setReplaySeq(nextSeq, cx) {
    const posts = this.detail?.posts ?? [];
    const maxSeq = posts.length ? posts[posts.length - 1].seq : 0;
    if (!maxSeq || nextSeq === null || nextSeq >= maxSeq) {
      this.replaySeq = null;
    } else {
      this.replaySeq = Math.max(1, nextSeq);
    }
    this.syncSliderToReplay();
    cx.notify();
  }

  togglePlayback(cx) {
    const posts = this.detail?.posts ?? [];
    const maxSeq = posts.length ? posts[posts.length - 1].seq : 0;
    if (maxSeq <= 1) return;
    if (this.replayPlaying) {
      this.stopPlayback();
      cx.notify();
      return;
    }
    if (this.replaySeq === null || this.replaySeq >= maxSeq) {
      this.replaySeq = 1;
      this.syncSliderToReplay();
    }
    this.replayPlaying = true;
    cx.notify();
    this.schedulePlaybackStep(cx);
  }

  schedulePlaybackStep(cx) {
    if (!this.replayPlaying) return;
    const posts = this.detail?.posts ?? [];
    const maxSeq = posts.length ? posts[posts.length - 1].seq : 0;
    const curSeq = this.replaySeq === null ? maxSeq : this.replaySeq;
    let delayMs = Math.round(720 / this.replaySpeed);
    if (this.replayPacing === "realtime") {
      const idx = posts.findIndex(p => p.seq === curSeq);
      if (idx >= 0 && idx + 1 < posts.length) {
        const dtSec = Math.max(0.2, Number(posts[idx + 1].created_at || 0) - Number(posts[idx].created_at || 0));
        delayMs = Math.round(Math.max(180, Math.min(1800, dtSec * 120)) / this.replaySpeed);
      }
    }
    this.playbackTask = cx.timer.after(Math.max(90, delayMs), cx => {
      if (!this.replayPlaying) return;
      const all = this.detail?.posts ?? [];
      const top = all.length ? all[all.length - 1].seq : 0;
      const nowSeq = this.replaySeq === null ? top : this.replaySeq;
      if (nowSeq >= top) {
        this.replaySeq = null;
        this.syncSliderToReplay();
        this.stopPlayback();
        cx.notify();
        return;
      }
      const next = nowSeq + 1;
      if (next >= top) {
        this.replaySeq = null;
        this.syncSliderToReplay();
        this.stopPlayback();
        cx.notify();
        return;
      }
      this.replaySeq = next;
      this.syncSliderToReplay();
      cx.notify();
      this.schedulePlaybackStep(cx);
    });
  }

  isPanelShown() {
    if (this.overlayId) return true;
    const root = layout();
    const panel = findNode(root, "panel");
    const body = findNode(root, "panel-body");
    if (!panel || !body) return true;
    const hasSwarmSlot = (body.children ?? []).some(c => c.id === "swarm");
    if (!hasSwarmSlot) return true;
    return !panel.hidden && body.active === "swarm";
  }

  toggleSidePanel(mode, cx) {
    const root = layout();
    const panel = findNode(root, "panel");
    const body = findNode(root, "panel-body");
    if (!panel || !body) {
      run("mod.open", { name: "swarm" });
      return;
    }
    const active = !panel.hidden && body.active === "swarm";
    if (mode === "collapse" || (mode === "toggle" && active)) {
      run("layout.hide", { id: "panel" });
    } else {
      run("layout.select", { stack: "panel-body", child: "swarm" });
      run("layout.show", { id: "panel" });
      this.refresh(cx, true);
    }
    cx.notify();
  }

  startEventWatch(cx) {
    if (this.watching) return;
    this.watching = true;
    const eventsDir = `${home()}/.config/herdr-swarm/events`;
    cx.spawn(async cx => {
      try {
        await this.command(["agents"]);
      } catch {}
      for (;;) {
        try {
          const w = watchFolder(eventsDir);
          this.watchHandle = w;
          const changed = await w;
          if (!changed || changed.length === 0) break;
          if (herdrWindow()?.visible !== false && this.isPanelShown() && !this.busy) {
            this.refresh(cx, false);
          }
        } catch {
          break;
        }
      }
      this.watching = false;
    });
  }

  async command(args) {
    const script = `${appHome()}/mods/swarm/swarm.py`;
    const res = await exec(this.python, [script, ...args], { timeout: 25000 });
    let parsed;
    try {
      parsed = JSON.parse(res.stdout);
    } catch {
      throw new Error((res.stderr || res.stdout || "Swarm core returned non-JSON output.").trim());
    }
    if (res.code !== 0 || !parsed.ok) {
      const error = new Error(parsed.error?.message || "Swarm operation failed.");
      error.code = parsed.error?.code || "";
      throw error;
    }
    return parsed.data;
  }

  refresh(cx, dispatch = false) {
    const space = spaces().find(s => s.active);
    const spaceId = space?.id || "";
    const cwd = activeSpaceFolder(space, panes()) || "";
    if (spaceId !== this.spaceId) {
      this.spaceId = spaceId;
      if (!props()?.swarm) this.selectedSwarmId = "";
    }
    if (this.busy) return;
    this.busy = true;
    const reqSwarm = this.selectedSwarmId;
    cx.spawn(async cx => {
      try {
        const cliArgs = ["snapshot"];
        if (spaceId) cliArgs.push("--space", spaceId);
        if (cwd) cliArgs.push("--cwd", cwd);
        if (reqSwarm) cliArgs.push("--swarm", reqSwarm);
        if (dispatch) cliArgs.push("--dispatch");
        const snap = await this.command(cliArgs);
        this.swarms = snap.swarms || [];
        this.detail = snap.active || null;
        if (Array.isArray(snap.installed_agents) && snap.installed_agents.length > 0) {
          this.knownAgents = snap.installed_agents;
        }
        if (this.detail?.swarm?.swarm_id) {
          this.selectedSwarmId = this.detail.swarm.swarm_id;
          const posts = this.filteredPosts();
          if (posts.length > 0) {
            const prevMax = this.lastMaxSeq || 0;
            const curMax = this.detail.swarm.post_count || 0;
            this.lastMaxSeq = curMax;
            if (this.follow && curMax > prevMax) {
              this.selectedPostSeq = posts[posts.length - 1].seq;
              this.boardScroll.scroll_to_item(Math.max(0, posts.length - 1));
            } else if (!this.selectedPostSeq) {
              this.selectedPostSeq = posts[posts.length - 1].seq;
            }
          }
          if (this.replaySeq === null) {
            this.replaySlider.set_value(1000);
          }
        }
        this.error = "";
      } catch (err) {
        this.error = String(err?.message ?? err);
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  // Fuse persisted member snapshot with Herdr's instant live terminals() & panes() signals
  enrichedMembers() {
    const raw = this.detail?.members ?? [];
    if (!raw.length) return [];
    const liveTermMap = new Map(terminals().map(t => [t.address, t]));
    const paneByTerm = new Map(panes().filter(p => p.terminal).map(p => [p.terminal, p]));
    return raw.map(m => {
      const term = m.terminal_address ? liveTermMap.get(m.terminal_address) : null;
      const pane = m.terminal_address ? paneByTerm.get(m.terminal_address) : null;
      let state = m.state;
      if (m.lifecycle === "killed") {
        state = "killed";
      } else if (term) {
        if (term.state !== "live") state = "stopped";
        else if (term.status === "blocked" || term.status === "error") state = "blocked";
        else if (term.status === "working") state = "working";
        else state = "waiting";
      }
      const prog = pane?.program ?? term?.program ?? null;
      return {
        ...m,
        state,
        hasPane: Boolean(pane),
        paneId: pane?.pane ?? null,
        icon: prog?.icon || m.icon,
        tint: prog?.icon ? Boolean(prog.tint) : Boolean(m.tint),
        liveTitle: term?.title || pane?.title || "",
      };
    });
  }

  filteredPosts() {
    const all = this.detail?.posts ?? [];
    const maxSeq = this.replaySeq !== null ? this.replaySeq : Infinity;
    const f = this.memberFilter.trim().toLowerCase();
    const q = (this.searchQuery || "").trim().toLowerCase();
    return all.filter(p => {
      if (p.seq > maxSeq) return false;
      if (this.kindFilter === "done") {
        const isDone = p.kind === "done" || /\[(done|verified|complete)\]/i.test(p.body || "");
        if (!isDone) return false;
      } else if (this.kindFilter === "brief" && p.kind !== "brief") {
        return false;
      }
      if (f) {
        const matchMember =
          p.sender === f ||
          (p.recipients ?? []).includes(f) ||
          (p.expanded_recipients ?? []).includes(f);
        if (!matchMember) return false;
      }
      if (q) {
        const hay = `#${p.seq} @${p.sender} ${(p.recipients ?? []).map(r => `@${r}`).join(" ")} ${p.body || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  // Synthesize threads/tasks fallback if detail came from an older snapshot or synthetic mock
  resolvedThreadsAndTasks(members) {
    if (Array.isArray(this.detail?.threads) && this.detail.threads.length > 0) {
      const tasks = Array.isArray(this.detail?.tasks) ? this.detail.tasks : [];
      const summary = this.detail?.task_summary || {
        done: tasks.filter(x => x.status === "done").length,
        total: tasks.length,
      };
      return { threads: this.detail.threads, tasks, summary };
    }
    const nonCoord = members.filter(m => m.role !== "coordinator" && m.role !== "monitor");
    const tasks = nonCoord.map(m => ({
      id: `auto-${m.name}`,
      thread_id: m.role === "verifier" ? "verification-gate" : "other",
      title: truncateText(m.brief || m.last_summary || `@${m.name}`, 72),
      member: m.name,
      status: m.state === "blocked" ? "blocked" : m.state === "working" ? "in_progress" : m.lifecycle === "killed" ? "done" : "pending",
      completed_seq: m.last_post_seq || 0,
    }));
    const threads = [];
    const verifiers = nonCoord.filter(m => m.role === "verifier");
    const workers = nonCoord.filter(m => m.role !== "verifier");
    if (workers.length) {
      const wt = tasks.filter(tk => tk.thread_id === "other");
      const done = wt.filter(tk => tk.status === "done").length;
      threads.push({
        id: "other",
        title: workers.length === 1 ? truncateText(workers[0].name, 36) : "Other",
        description: `${workers.length} worker(s) collaborating on the shared board.`,
        members: workers.map(w => w.name),
        tasks: wt,
        done_count: done,
        total_count: wt.length,
        status: wt.length > 0 && done === wt.length ? "done" : workers.some(w => w.state === "blocked") ? "blocked" : "active",
      });
    }
    if (verifiers.length) {
      const vt = tasks.filter(tk => tk.thread_id === "verification-gate");
      const done = vt.filter(tk => tk.status === "done").length;
      threads.push({
        id: "verification-gate",
        title: "Final verification gate",
        description: "Verify worker branches, run test suite, and sign off.",
        members: verifiers.map(v => v.name),
        tasks: vt,
        done_count: done,
        total_count: vt.length,
        status: vt.length > 0 && done === vt.length ? "done" : verifiers.some(v => v.state === "blocked") ? "blocked" : "active",
      });
    }
    return {
      threads,
      tasks,
      summary: { done: tasks.filter(x => x.status === "done").length, total: tasks.length },
    };
  }

  // Recompute Hive & Mentions topology dynamically at curSeq for interactive timeline scrubbing!
  computeGraphSnapshot(members) {
    const allPosts = this.detail?.posts ?? [];
    const maxSeq = allPosts.length ? allPosts[allPosts.length - 1].seq : 0;
    const isLive = this.replaySeq === null;
    const curSeq = isLive ? maxSeq : Math.min(this.replaySeq, maxSeq);
    const visiblePosts = allPosts.filter(p => p.seq <= curSeq);
    const latestPost = visiblePosts.length ? visiblePosts[visiblePosts.length - 1] : null;
    const memberMap = new Map(members.map(m => [m.name, m]));
    const { threads: baseThreads, tasks: baseTasks } = this.resolvedThreadsAndTasks(members);

    const taskDoneAtSeq = tk => {
      if (tk.status !== "done") return false;
      if (isLive) return true;
      const cseq = Number(tk.completed_seq || 0);
      return cseq > 0 ? cseq <= curSeq : curSeq >= maxSeq;
    };

    const doneTotal = baseTasks.filter(taskDoneAtSeq).length;
    const taskTotal = baseTasks.length;

    // Map each member to its hex id ("coordinator" or thread.id)
    const memberHex = new Map();
    for (const m of members) {
      if (m.role === "coordinator") memberHex.set(m.name, "coordinator");
    }
    const threads = baseThreads.map(th => {
      const thTasks = th.tasks || baseTasks.filter(tk => tk.thread_id === th.id);
      const doneN = thTasks.filter(taskDoneAtSeq).length;
      const totalN = thTasks.length || (th.total_count ?? 0);
      for (const mn of th.members || []) {
        memberHex.set(mn, th.id);
      }
      const liveBlocked = isLive && (th.members || []).some(mn => memberMap.get(mn)?.state === "blocked");
      const liveWorking = isLive && (th.members || []).some(mn => memberMap.get(mn)?.state === "working");
      let status = "pending";
      if (liveBlocked) status = "blocked";
      else if (totalN > 0 && doneN === totalN) status = "done";
      else if (liveWorking || visiblePosts.some(p => (th.members || []).includes(p.sender))) status = "active";
      return {
        ...th,
        done_count: doneN,
        total_count: totalN,
        status,
      };
    });

    // Edge aggregation + pending unanswered mentions up to curSeq
    const edgeMap = new Map();
    const sentCount = new Map();
    const recvCount = new Map();
    const pendingMentionFrom = new Map(); // target -> sender
    for (const p of visiblePosts) {
      sentCount.set(p.sender, (sentCount.get(p.sender) ?? 0) + 1);
      // Sender replying clears pending mention for sender
      pendingMentionFrom.delete(p.sender);
      for (const target of p.expanded_recipients ?? []) {
        recvCount.set(target, (recvCount.get(target) ?? 0) + 1);
        const key = `${p.sender}->${target}`;
        const prev = edgeMap.get(key) || { from: p.sender, to: target, count: 0, lastSeq: 0, lastKind: p.kind };
        prev.count += 1;
        prev.lastSeq = p.seq;
        prev.lastKind = p.kind;
        edgeMap.set(key, prev);
        if (target !== p.sender && p.kind !== "done") {
          pendingMentionFrom.set(target, p.sender);
        }
      }
    }

    // Just-sent hex edges from the post at curSeq
    const justSentHexEdges = [];
    const justSentHexSet = new Set();
    if (latestPost && (!isLive || this.detail?.swarm?.status === "active")) {
      const fromHex = memberHex.get(latestPost.sender) || (latestPost.sender === "user" ? "coordinator" : null);
      for (const target of latestPost.expanded_recipients ?? []) {
        const toHex = memberHex.get(target);
        if (fromHex && toHex && fromHex !== toHex) {
          const k = `${fromHex}->${toHex}`;
          if (!justSentHexSet.has(k)) {
            justSentHexSet.add(k);
            justSentHexEdges.push({ from: fromHex, to: toHex, seq: latestPost.seq });
          }
        }
      }
    }

    // Waiting-on hex edges (unanswered @mentions or blocked members)
    const waitingHexEdges = [];
    const waitingHexSet = new Set();
    if (this.detail?.swarm?.status !== "completed" || !isLive) {
      for (const [target, sender] of pendingMentionFrom.entries()) {
        const fromHex = memberHex.get(sender);
        const toHex = memberHex.get(target);
        if (fromHex && toHex && fromHex !== toHex) {
          const k = `${fromHex}->${toHex}`;
          if (!waitingHexSet.has(k) && !justSentHexSet.has(k)) {
            waitingHexSet.add(k);
            waitingHexEdges.push({ from: fromHex, to: toHex });
          }
        }
      }
    }

    const edges = [...edgeMap.values()].sort((a, b) => b.count - a.count || b.lastSeq - a.lastSeq);
    return {
      maxSeq,
      curSeq,
      isLive,
      visiblePosts,
      latestPost,
      threads,
      doneTotal,
      taskTotal,
      edges,
      sentCount,
      recvCount,
      justSentHexEdges,
      waitingHexEdges,
      pendingMentionFrom,
      memberHex,
    };
  }

  // ---------------------------------------------------------------------------
  // User Actions & CLI Commands
  // ---------------------------------------------------------------------------

  prefillMention(handle, cx) {
    const cur = this.postInput.value();
    const token = `@${handle} `;
    if (!cur.includes(`@${handle}`)) {
      this.postInput.set_value((cur ? cur.trimEnd() + " " : "") + token);
    }
    this.tab = "board";
    this.drawer = null;
    this.postInput.focus();
    cx.notify();
  }

  openDocsDrawer(docTab = "CONTEXT.md", cx) {
    this.activeDocTab = docTab || "CONTEXT.md";
    this.drawer = this.drawer === "docs" && docTab === this.activeDocTab ? null : "docs";
    this.error = "";
    cx.notify();
  }

  openNewSwarmDrawer(cx) {
    const space = spaces().find(s => s.active);
    const spaceAgents = liveAgents().filter(a => a.space === space?.id);
    if (spaceAgents.length > 0) {
      const focusedAgent = spaceAgents.find(a => a.focused) || spaceAgents[0];
      this.coordMode = "existing";
      this.coordAddress = focusedAgent.address;
    } else {
      this.coordMode = "spawn";
      const firstInstalled = this.knownAgents.find(a => a.installed) || this.knownAgents[0];
      this.coordAgent = firstInstalled?.key || "claude";
    }
    this.drawer = this.drawer === "new-swarm" ? null : "new-swarm";
    this.error = "";
    cx.notify();
    if (this.drawer === "new-swarm") {
      cx.timer.after(60, () => this.swarmTitleInput.focus());
    }
  }

  openAddMemberDrawer(defaultRole = "worker", cx) {
    this.newMemberRole = defaultRole;
    if (defaultRole === "verifier") {
      if (!this.memberNameInput.value().trim()) this.memberNameInput.set_value("verifier");
      this.newMemberWorkspace = "inherit";
      if (!this.memberThreadInput.value().trim()) this.memberThreadInput.set_value("Final release verification gate");
    } else if (defaultRole === "monitor") {
      if (!this.memberNameInput.value().trim()) this.memberNameInput.set_value("monitor");
      this.newMemberWorkspace = "inherit";
    } else {
      this.newMemberWorkspace = "worktree";
    }
    const firstInstalled = this.knownAgents.find(a => a.installed) || this.knownAgents[0];
    if (!this.newMemberAgent && firstInstalled) this.newMemberAgent = firstInstalled.key;
    this.drawer = this.drawer === "add-member" ? null : "add-member";
    this.error = "";
    cx.notify();
    if (this.drawer === "add-member") {
      cx.timer.after(60, () => this.memberNameInput.focus());
    }
  }

  submitCreateSwarm(cx) {
    if (this.busy) return;
    const space = spaces().find(s => s.active);
    const cwd = activeSpaceFolder(space, panes()) || home();
    const title = this.swarmTitleInput.value().trim();
    const goal = this.swarmGoalInput.value().trim();
    if (!title && !goal) {
      this.error = "Please enter a swarm title or goal.";
      cx.notify();
      return;
    }
    this.busy = true;
    this.error = "";
    cx.spawn(async cx => {
      try {
        const args = ["init", "--cwd", cwd];
        if (space?.id) args.push("--space", space.id);
        if (title) args.push("--title", title);
        if (goal) args.push("--goal", goal);
        if (this.coordMode === "existing" && this.coordAddress) {
          args.push("--coordinator-address", this.coordAddress);
        } else if (this.coordMode === "spawn") {
          args.push("--coordinator-agent", this.coordAgent);
        } else {
          args.push("--coordinator-agent", "human");
        }
        const created = await this.command(args);
        this.selectedSwarmId = created.swarm?.swarm_id || "";
        this.detail = created;
        this.swarmTitleInput.set_value("");
        this.swarmGoalInput.set_value("");
        this.drawer = null;
        this.tab = "overview";
        this.notice = `Swarm "${created.swarm?.title}" ready (.herdr-swarm/ initialized)`;
      } catch (err) {
        this.error = String(err?.message ?? err);
      } finally {
        this.busy = false;
        this.refresh(cx, true);
        cx.notify();
      }
    });
  }

  submitAddMember(cx) {
    if (this.busy || !this.detail?.swarm?.swarm_id) return;
    const name = this.memberNameInput.value().trim();
    const brief = this.memberBriefInput.value().trim();
    const model = this.memberModelInput.value().trim();
    const thread = this.memberThreadInput.value().trim();
    if (!name) {
      this.error = "Please enter a member handle (e.g., api-worker or verifier).";
      cx.notify();
      return;
    }
    if (!brief) {
      this.error = "Please enter an assignment brief.";
      cx.notify();
      return;
    }
    const swarmId = this.detail.swarm.swarm_id;
    this.busy = true;
    this.error = "";
    cx.spawn(async cx => {
      try {
        const args = [
          "add",
          "--swarm",
          swarmId,
          "--name",
          name,
          "--agent",
          this.newMemberAgent,
          "--role",
          this.newMemberRole,
          "--workspace",
          this.newMemberWorkspace,
          "--brief",
          brief,
          "--n",
          String(this.newMemberCount),
        ];
        if (model) args.push("--model", model);
        if (thread) args.push("--thread", thread);
        const res = await this.command(args);
        this.memberNameInput.set_value("");
        this.memberBriefInput.set_value("");
        this.memberModelInput.set_value("");
        this.memberThreadInput.set_value("");
        this.newMemberCount = 1;
        this.drawer = null;
        this.notice = `Spawned ${res.added?.map(a => `@${a.name}`).join(", ")}`;
      } catch (err) {
        this.error = String(err?.message ?? err);
      } finally {
        this.busy = false;
        this.refresh(cx, false);
        cx.notify();
      }
    });
  }

  submitBoardPost(cx) {
    const swarmId = this.detail?.swarm?.swarm_id;
    const body = this.postInput.value().trim();
    if (!swarmId || !body || this.busy) return;
    this.busy = true;
    this.error = "";
    cx.spawn(async cx => {
      try {
        await this.command(["post", "--swarm", swarmId, "--from", "user", "--body", body]);
        this.postInput.set_value("");
        this.follow = true;
        this.replaySeq = null;
        this.replaySlider.set_value(1000);
      } catch (err) {
        this.error = String(err?.message ?? err);
      } finally {
        this.busy = false;
        this.refresh(cx, false);
        cx.notify();
      }
    });
  }

  submitSteer(cx) {
    const swarmId = this.detail?.swarm?.swarm_id;
    const text = this.steerInput.value().trim();
    const target = this.steerTarget;
    if (!swarmId || !target || !text || this.busy) return;
    this.busy = true;
    this.error = "";
    cx.spawn(async cx => {
      try {
        await this.command(["steer", "--swarm", swarmId, "--member", target, "--body", text]);
        this.steerInput.set_value("");
        this.drawer = null;
        this.notice = `Sent direct message to @${target}`;
      } catch (err) {
        this.error = String(err?.message ?? err);
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  submitSwitchEngine(cx) {
    const swarmId = this.detail?.swarm?.swarm_id;
    const target = this.switchTarget;
    const agent = this.switchAgent;
    const model = this.switchModelInput.value().trim();
    if (!swarmId || !target || !agent || this.busy) return;
    this.busy = true;
    this.error = "";
    cx.spawn(async cx => {
      try {
        const args = ["switch", "--swarm", swarmId, "--member", target, "--agent", agent];
        if (model) args.push("--model", model);
        const res = await this.command(args);
        this.switchModelInput.set_value("");
        this.drawer = null;
        this.notice = `Switched @${target} to ${res.agent_label || agent} (git checkpoint synced to handoffs/${target}.md)`;
      } catch (err) {
        this.error = String(err?.message ?? err);
      } finally {
        this.busy = false;
        this.refresh(cx, false);
        cx.notify();
      }
    });
  }

  submitDocAppend(cx) {
    const swarmId = this.detail?.swarm?.swarm_id;
    const text = this.docAppendInput.value().trim();
    if (!swarmId || !text || this.busy) return;
    this.busy = true;
    this.error = "";
    cx.spawn(async cx => {
      try {
        if (this.activeDocTab === "DECISIONS.md") {
          await this.command(["context", "--swarm", swarmId, "--decision", text]);
          this.notice = "Decision recorded & mirrored across all worktrees";
        } else if (this.activeDocTab.startsWith("handoffs/")) {
          const member = this.activeDocTab.replace(/^handoffs\//, "").replace(/\.md$/, "");
          await this.command(["handoff", "--swarm", swarmId, "--member", member, "--notes", text, "--include-git"]);
          this.notice = `Handoff checkpoint synced to .herdr-swarm/handoffs/${member}.md`;
        } else {
          await this.command(["context", "--swarm", swarmId, "--append", text]);
          this.notice = "CONTEXT.md updated & mirrored across all worktrees";
        }
        this.docAppendInput.set_value("");
      } catch (err) {
        this.error = String(err?.message ?? err);
      } finally {
        this.busy = false;
        this.refresh(cx, false);
        cx.notify();
      }
    });
  }

  memberAction(action, member, cx) {
    const swarmId = this.detail?.swarm?.swarm_id;
    if (!swarmId || this.busy) return;
    if (action === "peek" && member.terminal_address) {
      run("terminal.peek", { terminal: member.terminal_address });
      return;
    }
    if (action === "keep" && member.terminal_address) {
      if (member.hasPane && member.paneId) {
        run("pane.focus", { pane: member.paneId });
      } else {
        run("terminal.keep", { terminal: member.terminal_address, place: "tab" });
      }
      return;
    }
    if (action === "handoff") {
      this.activeDocTab = member.role === "coordinator" ? "CONTEXT.md" : `handoffs/${member.name}.md`;
      this.drawer = "docs";
      cx.notify();
      return;
    }
    if (action === "steer") {
      this.steerTarget = member.name;
      this.drawer = "steer";
      cx.notify();
      cx.timer.after(60, () => this.steerInput.focus());
      return;
    }
    if (action === "switch") {
      this.switchTarget = member.name;
      const alt = this.knownAgents.find(a => a.installed && a.key !== member.agent_key) || this.knownAgents[0];
      this.switchAgent = alt?.key || "antigravity";
      this.switchModelInput.set_value("");
      this.drawer = "switch";
      this.error = "";
      cx.notify();
      return;
    }
    this.busy = true;
    this.error = "";
    cx.spawn(async cx => {
      try {
        if (action === "kill") {
          const args = ["kill", "--swarm", swarmId, "--member", member.name];
          let keptDirty = false;
          try {
            await this.command(this.cleanupWorktreeOnKill ? [...args, "--cleanup-worktree"] : args);
          } catch (err) {
            // Uncommitted work in the worktree: still retire the member, but keep its checkout
            if (err?.code !== "worktree_dirty") throw err;
            await this.command(args);
            keptDirty = true;
          }
          this.notice = keptDirty
            ? `Retired @${member.name} (worktree kept: it has uncommitted changes)`
            : `Retired @${member.name}`;
        } else if (action === "revive") {
          await this.command(["revive", "--swarm", swarmId, "--member", member.name]);
          this.notice = `Revived @${member.name} with .herdr-swarm/ handoff context`;
        } else if (action === "diff") {
          this.diffSnapshot = await this.command(["diff", "--swarm", swarmId, "--member", member.name]);
          this.drawer = "diff";
        }
      } catch (err) {
        this.error = String(err?.message ?? err);
      } finally {
        this.busy = false;
        this.refresh(cx, false);
        cx.notify();
      }
    });
  }

  setSwarmStatus(nextStatus, cx) {
    const swarmId = this.detail?.swarm?.swarm_id;
    if (!swarmId || this.busy) return;
    this.busy = true;
    cx.spawn(async cx => {
      try {
        if (nextStatus === "completed") {
          await this.command(["complete", "--swarm", swarmId]);
        } else {
          await this.command(["set", "--swarm", swarmId, "--status", nextStatus]);
        }
      } catch (err) {
        this.error = String(err?.message ?? err);
      } finally {
        this.busy = false;
        this.refresh(cx, false);
        cx.notify();
      }
    });
  }

  handleKey(e, cx) {
    if (this.inputFocused) {
      if (e.key === "escape") {
        this.searchInput.blur();
        this.postInput.blur();
        this.swarmTitleInput.blur();
        this.swarmGoalInput.blur();
        this.memberNameInput.blur();
        this.memberThreadInput.blur();
        this.memberModelInput.blur();
        this.memberBriefInput.blur();
        this.steerInput.blur();
        this.switchModelInput.blur();
        this.docAppendInput.blur();
        this.handle.focus();
        cx.stop_propagation();
        cx.notify();
      }
      return;
    }
    if (e.key === "escape") {
      if (this.drawer) { this.drawer = null; cx.stop_propagation(); cx.notify(); return; }
      if (this.memberFilter || this.searchQuery) {
        this.memberFilter = "";
        this.searchQuery = "";
        this.searchInput.set_value("");
        cx.stop_propagation();
        cx.notify();
        return;
      }
      if (this.replaySeq !== null) {
        this.stopPlayback();
        this.setReplaySeq(null, cx);
        cx.stop_propagation();
        return;
      }
      if (this.overlayId) { closeOverlay(this.overlayId); cx.stop_propagation(); return; }
      return;
    }
    if (e.modifiers?.control || e.modifiers?.platform || e.modifiers?.alt) return;
    const posts = this.filteredPosts();
    if (e.key === " " && this.tab === "graph") {
      this.togglePlayback(cx);
      cx.stop_propagation();
    } else if ((e.key === "j" || e.key === "down") && posts.length) {
      const idx = posts.findIndex(p => p.seq === this.selectedPostSeq);
      const next = Math.min(posts.length - 1, idx < 0 ? 0 : idx + 1);
      this.selectedPostSeq = posts[next].seq;
      this.follow = next === posts.length - 1;
      this.boardScroll.scroll_to_item(next);
      cx.stop_propagation();
      cx.notify();
    } else if ((e.key === "k" || e.key === "up") && posts.length) {
      const idx = posts.findIndex(p => p.seq === this.selectedPostSeq);
      const prev = Math.max(0, idx <= 0 ? 0 : idx - 1);
      this.selectedPostSeq = posts[prev].seq;
      this.follow = false;
      this.boardScroll.scroll_to_item(prev);
      cx.stop_propagation();
      cx.notify();
    } else if (e.key === "f") {
      this.follow = !this.follow;
      cx.stop_propagation();
      cx.notify();
    } else if (e.key === "p" && posts.length) {
      const sel = posts.find(p => p.seq === this.selectedPostSeq);
      if (this.memberFilter) this.memberFilter = "";
      else if (sel) this.memberFilter = sel.sender;
      cx.stop_propagation();
      cx.notify();
    } else if (e.key === "o") {
      const sel = posts.find(p => p.seq === this.selectedPostSeq);
      const members = this.enrichedMembers();
      const target = members.find(m => m.name === sel?.sender) || members.find(m => m.role === "coordinator");
      if (target?.terminal_address) {
        run("terminal.peek", { terminal: target.terminal_address });
        cx.stop_propagation();
      }
    } else if (e.key === "1") {
      this.tab = "overview"; this.drawer = null; cx.notify();
    } else if (e.key === "2") {
      this.tab = "board"; this.drawer = null; cx.notify();
    } else if (e.key === "3") {
      this.tab = "members"; this.drawer = null; cx.notify();
    } else if (e.key === "4") {
      this.tab = "graph"; this.drawer = null; cx.notify();
    } else if (e.key === "q" && this.overlayId) {
      closeOverlay(this.overlayId);
      cx.stop_propagation();
    }
  }

  // ---------------------------------------------------------------------------
  // Shared Chrome: Antigravity-style Top Title Bar + Clean Underline 4-Tab Bar
  // ---------------------------------------------------------------------------

  stateBadge(c, state, compact = false) {
    if (state === "working") {
      return h_flex()
        .gap(5)
        .items_center()
        .flex_none()
        .child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(c.blue).spin(900))
        .when(!compact, el => el.child(div().text_size(11).text_color(c.blue).child("Active")));
    }
    if (state === "blocked") {
      return div()
        .flex_none()
        .px(7)
        .h(18)
        .rounded(5)
        .bg(c.amberSoft)
        .text_size(10.5)
        .font_semibold()
        .text_color(c.amber)
        .flex()
        .items_center()
        .child(compact ? "!" : "Needs you");
    }
    if (state === "waiting") {
      return h_flex()
        .gap(5)
        .items_center()
        .flex_none()
        .child(div().size(7).rounded(4).border(1.5).border_color(c.dim))
        .when(!compact, el => el.child(div().text_size(11).text_color(c.dim).child("Waiting")));
    }
    if (state === "stopped") {
      return div()
        .flex_none()
        .px(6)
        .h(18)
        .rounded(4)
        .bg(c.cardRaised)
        .text_size(10.5)
        .text_color(c.muted)
        .flex()
        .items_center()
        .child("Stopped");
    }
    return div()
      .flex_none()
      .px(6)
      .h(18)
      .rounded(4)
      .text_size(10.5)
      .text_color(c.dim)
      .flex()
      .items_center()
      .child("Retired");
  }

  ghostBtn(c, id, content, tip, onClick, active = false) {
    return div()
      .id(id)
      .h(24)
      .px(7)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(6)
      .text_size(11.5)
      .bg(active ? c.cardRaised : c.bg)
      .text_color(active ? c.fg : c.muted)
      .hover(s => s.bg(c.cardHover).text_color(c.fg))
      .cursor_pointer()
      .tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(onClick)
      .child(content);
  }

  renderHeader(c, members) {
    const sw = this.detail?.swarm;
    const isReplaying = this.replaySeq !== null;
    const isBlocked = members.some(m => m.state === "blocked");
    const docsCount = (this.detail?.docs?.handoffs?.length || 0) + (this.detail?.docs?.context_md ? 2 : 0);
    const zoom = Number(settings()?.zoom) || 1;
    const compactHdr = this.width / zoom < 470;

    return v_flex()
      .flex_none()
      .bg(c.bg)
      // Row 1: Title + Live Indicator + Compact Utility Actions
      .child(
        h_flex()
          .h(46)
          .px(16)
          .gap(compactHdr ? 5 : 8)
          .items_center()
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .font_semibold()
              .text_size(compactHdr ? 14 : 15)
              .text_color(c.fg)
              .child(sw ? sw.title : "Swarm")
          )
          .when(Boolean(sw), el =>
            el.child(
              this.ghostBtn(
                c,
                "hdr-docs",
                compactHdr ? "Docs" : docsCount > 0 ? `Docs ${docsCount}` : "Docs",
                "Worktree context & handoff Markdown files (.herdr-swarm/)",
                (_e, cx) => this.openDocsDrawer(this.activeDocTab, cx),
                this.drawer === "docs"
              )
            )
          )
          .when(Boolean(sw), el =>
            el.child(
              this.ghostBtn(
                c,
                "hdr-add-member",
                "+",
                "Add heterogeneous worker / verifier",
                (_e, cx) => this.openAddMemberDrawer("worker", cx),
                this.drawer === "add-member"
              )
            )
          )
          .when(!compactHdr || !sw, el =>
            el.child(
              this.ghostBtn(
                c,
                "hdr-new-swarm",
                "New",
                "Create a new heterogeneous Swarm",
                (_e, cx) => this.openNewSwarmDrawer(cx),
                this.drawer === "new-swarm"
              )
            )
          )
          .when(!this.overlayId, el =>
            el.child(
              this.ghostBtn(
                c,
                "hdr-expand",
                svg("mods/swarm/expand.svg").size(13),
                "Open expanded Swarm window",
                () => run("mod.open", { name: "swarm" })
              )
            )
          )
          .when(!compactHdr, el =>
            el.child(
              this.ghostBtn(
                c,
                "hdr-refresh",
                svg("mods/swarm/refresh.svg").size(12.5),
                "Refresh swarm snapshot & worktree handoffs",
                (_e, cx) => this.refresh(cx, true)
              )
            )
          )
          // Antigravity top-right "• Live" indicator
          .when(Boolean(sw), el =>
            el.child(
              h_flex()
                .id("hdr-live-pill")
                .pl(6)
                .gap(6)
                .items_center()
                .flex_none()
                .cursor_pointer()
                .tooltip(isReplaying ? "Click to return to Live" : "Live swarm state")
                .on_click((_e, cx) => {
                  if (this.replaySeq !== null) {
                    this.stopPlayback();
                    this.setReplaySeq(null, cx);
                  } else {
                    this.refresh(cx, true);
                  }
                })
                .child(
                  div()
                    .size(7)
                    .rounded(4)
                    .bg(isReplaying ? c.blue : isBlocked ? c.amber : c.green)
                )
                .child(
                  div()
                    .text_size(12.5)
                    .text_color(isReplaying ? c.blue : c.muted)
                    .child(isReplaying ? `#${this.replaySeq}` : "Live")
                )
            )
          )
          .when(Boolean(this.overlayId), el =>
            el.child(
              this.ghostBtn(c, "hdr-close-overlay", "✕", "Close Swarm window (Esc)", () => closeOverlay(this.overlayId))
            )
          )
      )
      // Optional multi-swarm switcher strip when > 1 swarms exist
      .when(this.swarms.length > 1, el =>
        el.child(
          h_flex()
            .id("swarm-switcher")
            .h(28)
            .px(16)
            .pb(4)
            .gap(6)
            .items_center()
            .overflow_x_scrollbar()
            .children(
              this.swarms.map(s => {
                const on = s.swarm_id === sw?.swarm_id;
                return h_flex()
                  .id(`sw-pill-${s.swarm_id}`)
                  .h(22)
                  .px(8)
                  .gap(5)
                  .rounded(6)
                  .flex_none()
                  .items_center()
                  .cursor_pointer()
                  .border(1)
                  .border_color(on ? c.border : c.bg)
                  .bg(on ? c.cardRaised : c.bg)
                  .text_size(11.5)
                  .text_color(on ? c.fg : c.muted)
                  .hover(st => st.bg(c.cardHover))
                  .on_click((_e, cx) => {
                    this.selectedSwarmId = s.swarm_id;
                    this.memberFilter = "";
                    this.stopPlayback();
                    this.replaySeq = null;
                    this.replaySlider.set_value(1000);
                    this.refresh(cx, false);
                  })
                  .child(div().max_w(160).truncate().child(s.title))
                  .child(div().text_size(10.5).text_color(c.dim).child(String(s.post_count)));
              })
            )
        )
      );
  }

  renderTabStrip(c, members) {
    const sw = this.detail?.swarm;
    const postCount = sw?.post_count ?? (this.detail?.posts?.length ?? 0);
    const activeMembersCount = members.filter(m => m.lifecycle !== "killed").length;

    const tabItem = (id, label, count = null) => {
      const active = this.tab === id && !this.drawer;
      return v_flex()
        .id(`tab-btn-${id}`)
        .flex_none()
        .cursor_pointer()
        .on_click((_e, cx) => {
          this.tab = id;
          this.drawer = null;
          cx.notify();
        })
        .child(
          h_flex()
            .h(34)
            .px(2)
            .gap(6)
            .items_center()
            .child(
              div()
                .text_size(13.5)
                .font_medium()
                .text_color(active ? c.fg : c.muted)
                .hover(s => s.text_color(c.fg))
                .child(label)
            )
            .when(count !== null, el =>
              el.child(div().text_size(12.5).text_color(c.dim).child(String(count)))
            )
        )
        .child(div().h(2).w_full().rounded(1).bg(active ? c.fg : c.bg));
    };

    return h_flex()
      .px(16)
      .gap(20)
      .flex_none()
      .items_end()
      .bg(c.bg)
      .border_b(1)
      .border_color(c.borderSubtle)
      .child(tabItem("overview", "Overview", null))
      .child(tabItem("board", "Board", postCount))
      .child(tabItem("members", "Members", activeMembersCount))
      .child(tabItem("graph", "Graph", null));
  }

  renderBlockedBanner(c, members) {
    const blocked = members.filter(m => m.state === "blocked");
    if (!blocked.length) return null;
    const first = blocked[0];
    return h_flex()
      .px(16)
      .py(8)
      .gap(8)
      .flex_none()
      .items_center()
      .bg(c.amberSoft)
      .border_b(1)
      .border_color(c.amber + "55")
      .child(div().text_size(12).font_semibold().text_color(c.amber).child(`! ${blocked.length} member waiting for approval`))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(c.fg).child(`@${first.name} (${first.agent_label})`))
      .when(Boolean(first.terminal_address), el =>
        el.child(
          div()
            .id(`jump-blocked-${first.name}`)
            .px(9)
            .h(23)
            .rounded(6)
            .bg(c.amber)
            .text_color("#0b0c0e")
            .text_size(11.5)
            .font_semibold()
            .flex()
            .items_center()
            .cursor_pointer()
            .on_click(() => run("terminal.peek", { terminal: first.terminal_address }))
            .child("Inspect")
        )
      )
      .when(first.agent_key !== "human", el =>
        el.child(
          div()
            .id(`switch-blocked-${first.name}`)
            .px(9)
            .h(23)
            .rounded(6)
            .bg(c.card)
            .border(1)
            .border_color(c.amber + "88")
            .text_color(c.fg)
            .text_size(11.5)
            .flex()
            .items_center()
            .cursor_pointer()
            .hover(s => s.bg(c.cardHover))
            .on_click((_e, cx) => this.memberAction("switch", first, cx))
            .child("Switch Engine")
        )
      );
  }

  // ---------------------------------------------------------------------------
  // Tab 1: Overview (1:1 Antigravity Swarm Overview — Goal / Tasks / Threads / The team)
  // ---------------------------------------------------------------------------

  renderOverviewPane(c, members) {
    const sw = this.detail?.swarm;
    const { threads, tasks, summary } = this.resolvedThreadsAndTasks(members);
    const { headline, subline } = splitGoalHeadline(sw?.title, sw?.goal);
    const allTasksDone = summary.total > 0 && summary.done === summary.total;
    const memberMap = new Map(members.map(m => [m.name, m]));

    const teamList = members.filter(m => m.role === "coordinator" || m.lifecycle !== "killed");
    const handoffCount = this.detail?.docs?.handoffs?.length || 0;

    return v_flex()
      .id("overview-scroll")
      .flex_1()
      .min_h(0)
      .px(16)
      .py(16)
      .gap(14)
      .bg(c.bg)
      .overflow_y_scrollbar()
      // 1. GOAL Card
      .child(
        v_flex()
          .id("overview-goal-card")
          .p(16)
          .gap(7)
          .rounded(11)
          .border(1)
          .border_color(c.border)
          .bg(c.card)
          .child(
            h_flex()
              .items_center()
              .justify_between()
              .child(div().text_size(11).font_medium().text_color(c.dim).child("GOAL"))
              .child(
                div()
                  .id("overview-open-docs")
                  .px(8)
                  .h(20)
                  .rounded(5)
                  .bg(c.cardRaised)
                  .border(1)
                  .border_color(c.borderSubtle)
                  .text_size(10.5)
                  .text_color(c.muted)
                  .flex()
                  .items_center()
                  .cursor_pointer()
                  .hover(s => s.bg(c.cardHover).text_color(c.fg))
                  .on_click((_e, cx) => this.openDocsDrawer("CONTEXT.md", cx))
                  .child(`.herdr-swarm/ · ${handoffCount} handoff${handoffCount === 1 ? "" : "s"}`)
              )
          )
          .child(div().text_size(15.5).font_semibold().text_color(c.fg).child(headline))
          .when(Boolean(subline), el =>
            el.child(div().text_size(13).line_height(1.45).text_color(c.muted).child(subline))
          )
      )
      // 2. Tasks Done Accordion Card
      .child(
        v_flex()
          .rounded(11)
          .border(1)
          .border_color(c.border)
          .bg(c.card)
          .overflow_hidden()
          .child(
            h_flex()
              .id("overview-tasks-toggle")
              .px(15)
              .py(12)
              .gap(10)
              .items_center()
              .cursor_pointer()
              .hover(s => s.bg(c.cardHover))
              .on_click((_e, cx) => {
                this.tasksExpanded = !this.tasksExpanded;
                cx.notify();
              })
              .child(
                div()
                  .size(20)
                  .rounded(10)
                  .flex_none()
                  .flex()
                  .items_center()
                  .justify_center()
                  .bg(allTasksDone ? c.greenSoft : c.cardRaised)
                  .child(
                    allTasksDone
                      ? svg("mods/swarm/check.svg").size(12).text_color(c.green)
                      : div().size(7).rounded(4).bg(summary.total > 0 ? c.blue : c.dim)
                  )
              )
              .child(
                h_flex()
                  .gap(5)
                  .items_center()
                  .flex_1()
                  .child(div().text_size(13.5).font_semibold().text_color(c.fg).child(`${summary.done} of ${summary.total}`))
                  .child(div().text_size(13.5).text_color(c.muted).child("tasks done"))
              )
              .child(
                svg(this.tasksExpanded ? "mods/swarm/chev-down.svg" : "mods/swarm/chev-down.svg")
                  .size(14)
                  .text_color(c.dim)
              )
          )
          .when(this.tasksExpanded && tasks.length > 0, el =>
            el.child(
              v_flex()
                .px(15)
                .pb(12)
                .pt(4)
                .gap(7)
                .border_t(1)
                .border_color(c.borderSubtle)
                .children(
                  tasks.map(tk => {
                    const done = tk.status === "done";
                    const blocked = tk.status === "blocked";
                    return h_flex()
                      .id(`overview-task-${tk.id}`)
                      .gap(8)
                      .items_center()
                      .child(
                        div()
                          .size(7)
                          .rounded(4)
                          .flex_none()
                          .bg(done ? c.green : blocked ? c.amber : tk.status === "in_progress" ? c.blue : c.dim)
                      )
                      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(done ? c.muted : c.fg).child(tk.title))
                      .when(Boolean(tk.member), x =>
                        x.child(
                          div()
                            .px(6)
                            .h(18)
                            .rounded(4)
                            .bg(c.pillBg)
                            .text_size(10.5)
                            .text_color(c.muted)
                            .flex()
                            .items_center()
                            .child(`@${tk.member}`)
                        )
                      );
                  })
                )
            )
          )
      )
      // 3. Threads Section
      .when(threads.length > 0, el =>
        el
          .child(div().pt(6).text_size(13.5).font_semibold().text_color(c.fg).child("Threads"))
          .child(
            v_flex()
              .gap(10)
              .children(
                threads.map(th => {
                  const isDone = th.status === "done";
                  const isBlocked = th.status === "blocked";
                  const isActive = th.status === "active";
                  const dotColor = isDone ? c.green : isBlocked ? c.amber : isActive ? c.blue : c.dim;
                  const statusLabel = isDone ? "Done" : isBlocked ? "Needs you" : isActive ? "Active" : "Pending";
                  const ratio = th.total_count > 0 ? Math.min(1, th.done_count / th.total_count) : 0;
                  const fillW = Math.max(ratio > 0 ? 4 : 0, Math.round(ratio * 28));
                  const expanded = this.expandedThreads.has(th.id);
                  const thMembers = (th.members || []).map(mn => memberMap.get(mn)).filter(Boolean);

                  return v_flex()
                    .id(`overview-thread-${th.id}`)
                    .rounded(11)
                    .border(1)
                    .border_color(c.border)
                    .bg(c.card)
                    .overflow_hidden()
                    .child(
                      v_flex()
                        .px(15)
                        .py(13)
                        .gap(6)
                        .cursor_pointer()
                        .hover(s => s.bg(c.cardHover))
                        .on_click((_e, cx) => {
                          if (this.expandedThreads.has(th.id)) this.expandedThreads.delete(th.id);
                          else this.expandedThreads.add(th.id);
                          cx.notify();
                        })
                        .child(
                          h_flex()
                            .gap(8)
                            .items_center()
                            .child(div().size(7).rounded(4).flex_none().bg(dotColor))
                            .child(div().min_w(0).truncate().text_size(14).font_semibold().text_color(c.fg).child(th.title))
                            .child(div().flex_none().text_size(12.5).text_color(c.dim).child(statusLabel))
                            .child(div().flex_1())
                            .child(
                              h_flex()
                                .gap(8)
                                .items_center()
                                .flex_none()
                                .child(
                                  div()
                                    .w(28)
                                    .h(3.5)
                                    .rounded(2)
                                    .bg(c.trackBg)
                                    .overflow_hidden()
                                    .child(div().w(fillW).h(3.5).rounded(2).bg(isBlocked ? c.amber : c.green))
                                )
                                .child(div().text_size(12.5).text_color(c.muted).child(`${th.done_count}/${th.total_count}`))
                                .child(
                                  svg(expanded ? "mods/swarm/chev-down.svg" : "mods/swarm/chev-right.svg")
                                    .size(13)
                                    .text_color(c.dim)
                                )
                            )
                        )
                        .when(Boolean(th.description), x =>
                          x.child(div().pl(15).text_size(12.8).line_height(1.4).text_color(c.muted).child(th.description))
                        )
                    )
                    .when(expanded, x =>
                      x.child(
                        v_flex()
                          .px(15)
                          .py(10)
                          .gap(8)
                          .border_t(1)
                          .border_color(c.borderSubtle)
                          .bg(c.bg + "66")
                          .children(
                            thMembers.map(m =>
                              h_flex()
                                .gap(8)
                                .items_center()
                                .child(image(memberAvatarPath(m, false)).w(22).h(22).rounded(5).flex_none())
                                .child(div().text_size(12).font_medium().text_color(c.fg).child(`@${m.name}`))
                                .child(div().text_size(11).text_color(c.dim).child(m.agent_label))
                                .when(Boolean(m.branch), b =>
                                  b.child(
                                    div()
                                      .px(5)
                                      .h(17)
                                      .rounded(4)
                                      .bg(c.pillBg)
                                      .text_size(10)
                                      .text_color(c.muted)
                                      .flex()
                                      .items_center()
                                      .child(m.branch.split("/").pop())
                                  )
                                )
                                .child(div().flex_1())
                                .child(
                                  div()
                                    .id(`th-ho-${m.name}`)
                                    .px(7)
                                    .h(20)
                                    .rounded(5)
                                    .bg(c.cardRaised)
                                    .text_size(10.5)
                                    .text_color(c.muted)
                                    .flex()
                                    .items_center()
                                    .cursor_pointer()
                                    .hover(s => s.bg(c.cardHover).text_color(c.fg))
                                    .on_click((_e, cx) => this.memberAction("handoff", m, cx))
                                    .child("Handoff")
                                )
                                .child(
                                  div()
                                    .id(`th-board-${m.name}`)
                                    .px(7)
                                    .h(20)
                                    .rounded(5)
                                    .bg(c.cardRaised)
                                    .text_size(10.5)
                                    .text_color(c.muted)
                                    .flex()
                                    .items_center()
                                    .cursor_pointer()
                                    .hover(s => s.bg(c.cardHover).text_color(c.fg))
                                    .on_click((_e, cx) => {
                                      this.memberFilter = m.name;
                                      this.tab = "board";
                                      cx.notify();
                                    })
                                    .child("Posts →")
                                )
                            )
                          )
                      )
                    );
                })
              )
          )
      )
      // 4. The team Section (Coordinator Queen Bee + Active heterogeneous members)
      .child(div().pt(8).text_size(13.5).font_semibold().text_color(c.fg).child("The team"))
      .child(
        v_flex()
          .gap(10)
          .children(
            teamList.map(m => {
              const isCoord = m.role === "coordinator";
              const titleText = isCoord ? "Coordinator" : `@${m.name}`;
              const subtitle = m.last_summary || m.liveTitle || (isCoord ? sw?.goal || sw?.title : m.brief) || "";
              return h_flex()
                .id(`team-card-${m.name}`)
                .p(12)
                .gap(14)
                .rounded(11)
                .border(1)
                .border_color(m.state === "blocked" ? c.amber + "88" : c.border)
                .bg(c.card)
                .items_center()
                .cursor_pointer()
                .hover(s => s.bg(c.cardHover))
                .on_click((_e, cx) => {
                  if (m.terminal_address && m.lifecycle !== "killed") {
                    run("terminal.peek", { terminal: m.terminal_address });
                  } else {
                    this.tab = "members";
                    cx.notify();
                  }
                })
                .child(image(memberAvatarPath(m, false)).w(52).h(52).rounded(10).flex_none())
                .child(
                  v_flex()
                    .flex_1()
                    .min_w(0)
                    .gap(4)
                    .child(
                      h_flex()
                        .gap(8)
                        .items_center()
                        .child(div().text_size(14.5).font_semibold().text_color(c.fg).child(titleText))
                        .when(m.agent_key && m.agent_key !== "human", x =>
                          x.child(
                            h_flex()
                              .px(6)
                              .h(18)
                              .gap(4)
                              .rounded(4)
                              .bg(c.cardRaised)
                              .items_center()
                              .when(Boolean(m.icon), y => y.child(agentIcon(m, 11, c.muted)))
                              .child(div().text_size(10.5).text_color(c.muted).child(m.agent_label))
                          )
                        )
                        .child(div().flex_1())
                        .when(!isCoord || m.state === "working" || m.state === "blocked", x =>
                          x.child(this.stateBadge(c, m.state, false))
                        )
                    )
                    .child(div().truncate().text_size(13).text_color(c.muted).child(subtitle))
                );
            })
          )
      );
  }

  // ---------------------------------------------------------------------------
  // Tab 2: Board (1:1 Antigravity Swarm Board — Search Bar + Clean Bee Feed + Composer)
  // ---------------------------------------------------------------------------

  renderBoardPane(c, members, posts) {
    const memberByName = new Map(members.map(m => [m.name, m]));
    const activeHandles = ["all", ...members.filter(m => m.lifecycle !== "killed").map(m => m.name)];
    const hasFilters = Boolean(this.memberFilter || this.kindFilter !== "all");

    const postRow = (p, index) => {
      const selected = p.seq === this.selectedPostSeq;
      const senderMeta = memberByName.get(p.sender);
      const recips = (p.recipients ?? []).length ? p.recipients.map(r => `@${r}`).join(" ") : "";
      const ts = formatBoardTimestamp(p.created_at);
      const avatarSrc = memberAvatarPath(senderMeta || { name: p.sender, role: p.sender === "coordinator" ? "coordinator" : "worker" }, false);

      return h_flex()
        .id(`post-${p.seq}`)
        .px(16)
        .py(12)
        .gap(12)
        .flex_none()
        .items_start()
        .bg(selected ? c.card : c.bg)
        .border_b(1)
        .border_color(c.borderSubtle)
        .hover(s => s.bg(selected ? c.card : c.card + "88"))
        .cursor_pointer()
        .on_click((_e, cx) => {
          this.selectedPostSeq = p.seq;
          cx.notify();
        })
        // Left Pixel Bee Avatar (exact screenshot #2 proportion)
        .child(
          div()
            .pt(1)
            .flex_none()
            .tooltip(senderMeta ? `@${senderMeta.name} (${senderMeta.agent_label})` : `@${p.sender}`)
            .child(image(avatarSrc).w(28).h(28).rounded(7).flex_none())
        )
        // Right Message Header + Rich Markdown Content
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(6)
            .child(
              h_flex()
                .gap(6)
                .items_center()
                .child(
                  div()
                    .text_size(13.5)
                    .font_semibold()
                    .text_color(c.fg)
                    .child(`@${p.sender}`)
                )
                .when(Boolean(recips), el =>
                  el
                    .child(div().text_size(12.5).text_color(c.dim).child("→"))
                    .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(c.muted).child(recips))
                )
                .when(!recips, el => el.child(div().flex_1()))
                .child(
                  div()
                    .flex_none()
                    .text_size(11.5)
                    .text_color(c.dim)
                    .child(ts ? `#${p.seq} · ${ts}` : `#${p.seq}`)
                )
            )
            .child(
              div()
                .text_size(13.2)
                .line_height(1.55)
                .text_color(c.body)
                .child(
                  TextView.markdown(`md-${this.selectedSwarmId}-${p.seq}-${index}`, enhanceBoardMarkdown(p.body))
                    .raw_html(false)
                    .selectable(true)
                    .scrollable(false)
                )
            )
        );
    };

    return v_flex()
      .flex_1()
      .min_w(0)
      .min_h(0)
      .bg(c.bg)
      // Antigravity Search + Filter Bar
      .child(
        h_flex()
          .px(16)
          .pt(12)
          .pb(10)
          .gap(8)
          .flex_none()
          .items_center()
          .child(
            h_flex()
              .flex_1()
              .h(34)
              .px(11)
              .gap(8)
              .rounded(8)
              .border(1)
              .border_color(c.border)
              .bg(c.inputBg)
              .items_center()
              .child(svg("mods/swarm/search.svg").size(14).flex_none().text_color(c.dim))
              .child(
                Input.new(this.searchInput)
                  .flex_1()
                  .h(30)
                  .items_center()
                  .bg(c.inputBg)
                  .text_size(13)
                  .text_color(c.fg)
              )
              .when(Boolean(this.searchQuery), el =>
                el.child(
                  div()
                    .id("clear-search")
                    .text_size(12)
                    .text_color(c.dim)
                    .cursor_pointer()
                    .hover(s => s.text_color(c.fg))
                    .on_click((_e, cx) => {
                      this.searchQuery = "";
                      this.searchInput.set_value("");
                      cx.notify();
                    })
                    .child("✕")
                )
              )
          )
          .child(
            div()
              .id("toggle-board-filters")
              .size(34)
              .rounded(8)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .cursor_pointer()
              .bg(this.showFilterBar || hasFilters ? c.cardRaised : c.bg)
              .border(1)
              .border_color(hasFilters ? c.blue : c.bg)
              .hover(s => s.bg(c.cardHover))
              .tooltip("Filter by member or message type")
              .on_click((_e, cx) => {
                this.showFilterBar = !this.showFilterBar;
                cx.notify();
              })
              .child(svg("mods/swarm/filter.svg").size(15).text_color(hasFilters ? c.blue : c.muted))
          )
      )
      // Collapsible Filter Chip Strip
      .when(this.showFilterBar || hasFilters, el =>
        el.child(
          h_flex()
            .id("board-filter-scroll")
            .h(34)
            .px(16)
            .pb(6)
            .gap(6)
            .flex_none()
            .items_center()
            .overflow_x_scrollbar()
            .border_b(1)
            .border_color(c.borderSubtle)
            .child(
              div()
                .id("flt-all")
                .px(8)
                .h(22)
                .rounded(6)
                .flex_none()
                .flex()
                .items_center()
                .cursor_pointer()
                .bg(!this.memberFilter && this.kindFilter === "all" ? c.cardRaised : c.bg)
                .border(1)
                .border_color(!this.memberFilter && this.kindFilter === "all" ? c.border : c.borderSubtle)
                .text_size(11.5)
                .text_color(!this.memberFilter && this.kindFilter === "all" ? c.fg : c.muted)
                .on_click((_e, cx) => {
                  this.memberFilter = "";
                  this.kindFilter = "all";
                  cx.notify();
                })
                .child("All")
            )
            .child(
              div()
                .id("flt-done")
                .px(8)
                .h(22)
                .rounded(6)
                .flex_none()
                .flex()
                .items_center()
                .cursor_pointer()
                .bg(this.kindFilter === "done" ? c.greenSoft : c.bg)
                .border(1)
                .border_color(this.kindFilter === "done" ? c.green : c.borderSubtle)
                .text_size(11.5)
                .text_color(this.kindFilter === "done" ? c.green : c.muted)
                .on_click((_e, cx) => {
                  this.kindFilter = this.kindFilter === "done" ? "all" : "done";
                  cx.notify();
                })
                .child("[verified]/[done]")
            )
            .children(
              members.map(m => {
                const on = this.memberFilter === m.name;
                return div()
                  .id(`flt-${m.name}`)
                  .px(8)
                  .h(22)
                  .rounded(6)
                  .flex_none()
                  .flex()
                  .items_center()
                  .cursor_pointer()
                  .bg(on ? c.cardRaised : c.bg)
                  .border(1)
                  .border_color(on ? c.blue : c.borderSubtle)
                  .text_size(11.5)
                  .text_color(on ? c.fg : c.muted)
                  .hover(s => s.bg(c.cardHover))
                  .on_click((_e, cx) => {
                    this.memberFilter = on ? "" : m.name;
                    cx.notify();
                  })
                  .child(`@${m.name}`);
              })
            )
            .child(div().flex_1())
            .child(
              div()
                .id("toggle-follow")
                .px(8)
                .h(22)
                .rounded(6)
                .flex_none()
                .flex()
                .items_center()
                .cursor_pointer()
                .bg(this.follow ? c.blueSoft : c.bg)
                .text_size(11)
                .text_color(this.follow ? c.blue : c.dim)
                .on_click((_e, cx) => { this.follow = !this.follow; cx.notify(); })
                .child(this.follow ? "Follow ●" : "Follow ○")
            )
        )
      )
      // Feed Stream
      .child(
        v_flex()
          .id("board-posts-list")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .track_scroll(this.boardScroll)
          .children(posts.map(postRow))
          .when(posts.length === 0, el =>
            el.child(
              div()
                .p(24)
                .text_center()
                .text_size(13)
                .text_color(c.dim)
                .child(
                  this.searchQuery || this.memberFilter
                    ? "No matching posts on the board."
                    : "No board posts yet. Mention @coordinator below to start collaborating."
                )
            )
          )
      )
      // Docked @mention Composer
      .child(
        v_flex()
          .px(14)
          .py(10)
          .gap(6)
          .flex_none()
          .bg(c.card)
          .border_t(1)
          .border_color(c.borderSubtle)
          .child(
            h_flex()
              .id("mention-quick-bar")
              .h(24)
              .gap(5)
              .flex_none()
              .items_center()
              .overflow_x_scrollbar()
              .children(
                activeHandles.slice(0, 8).map(h =>
                  div()
                    .id(`quick-at-${h}`)
                    .px(7)
                    .h(20)
                    .rounded(5)
                    .bg(c.pillBg)
                    .text_size(11)
                    .text_color(c.muted)
                    .flex_none()
                    .flex()
                    .items_center()
                    .cursor_pointer()
                    .hover(s => s.bg(c.cardHover).text_color(c.fg))
                    .on_click((_e, cx) => this.prefillMention(h, cx))
                    .child(`@${h}`)
                )
              )
          )
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .child(
                Input.new(this.postInput)
                  .flex_1()
                  .h(32)
                  .px(10)
                  .items_center()
                  .rounded(7)
                  .border(1)
                  .border_color(c.border)
                  .bg(c.inputBg)
                  .text_size(12.5)
                  .text_color(c.fg)
              )
              .child(
                div()
                  .id("btn-post-board")
                  .w(34)
                  .h(32)
                  .rounded(7)
                  .bg(c.solid)
                  .text_color(c.solidFg)
                  .flex_none()
                  .flex()
                  .items_center()
                  .justify_center()
                  .cursor_pointer()
                  .tooltip("Post to shared board & wake @mentioned members")
                  .on_click((_e, cx) => this.submitBoardPost(cx))
                  .child(svg("mods/swarm/send.svg").size(14))
              )
          )
      );
  }

  // ---------------------------------------------------------------------------
  // Tab 3: Members (Heterogeneous CLI Engines + Worktree Handoffs + Hot-Swap)
  // ---------------------------------------------------------------------------

  renderMemberCard(c, m) {
    const hovered = this.hoveredMember === m.name;
    const isKilled = m.lifecycle === "killed";
    const actionChip = (id, label, tip, fn, danger = false) =>
      div()
        .id(id)
        .px(7)
        .h(21)
        .rounded(5)
        .bg(c.cardRaised)
        .border(1)
        .border_color(c.border)
        .text_size(11)
        .text_color(danger ? c.danger : c.muted)
        .flex()
        .items_center()
        .cursor_pointer()
        .tooltip(tip)
        .hover(s => s.bg(c.cardHover).text_color(danger ? c.danger : c.fg))
        .on_click((e, cx) => {
          cx.stop_propagation();
          fn(e, cx);
        })
        .child(label);

    return v_flex()
      .id(`mem-card-${m.name}`)
      .p(12)
      .gap(7)
      .rounded(11)
      .flex_none()
      .border(1)
      .border_color(m.state === "blocked" ? c.amber + "88" : c.border)
      .bg(c.card)
      .when(isKilled, el => el.opacity(0.62))
      .hover(s => s.bg(c.cardHover))
      .on_hover((on, cx) => {
        if (on) this.hoveredMember = m.name;
        else if (this.hoveredMember === m.name) this.hoveredMember = null;
        cx.notify();
      })
      .on_click((_e, cx) => {
        if (m.terminal_address && !isKilled) {
          run("terminal.peek", { terminal: m.terminal_address });
        } else {
          this.memberFilter = m.name;
          this.tab = "board";
          cx.notify();
        }
      })
      // Row 1: Pixel Bee Avatar + @name + Role + Unread + State
      .child(
        h_flex()
          .gap(10)
          .items_center()
          .child(image(memberAvatarPath(m, isKilled)).w(34).h(34).rounded(8).flex_none())
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .gap(3)
              .child(
                h_flex()
                  .gap(6)
                  .items_center()
                  .child(div().font_semibold().text_size(13.5).text_color(c.fg).child(`@${m.name}`))
                  .child(
                    div()
                      .px(6)
                      .h(17)
                      .rounded(4)
                      .bg(c.cardRaised)
                      .text_size(10.5)
                      .text_color(c.muted)
                      .flex()
                      .items_center()
                      .child(ROLE_LABELS[m.role] || m.role)
                  )
                  .child(div().flex_1())
                  .when(m.unread_mentions > 0, el =>
                    el.child(
                      div()
                        .px(6)
                        .h(17)
                        .rounded(8)
                        .bg(c.blueSoft)
                        .text_size(10.5)
                        .text_color(c.blue)
                        .flex()
                        .items_center()
                        .child(`unread ${m.unread_mentions}`)
                    )
                  )
                  .child(this.stateBadge(c, m.state, false))
              )
              .child(
                h_flex()
                  .gap(6)
                  .items_center()
                  .text_size(11.5)
                  .text_color(c.dim)
                  .when(Boolean(m.icon), el => el.child(agentIcon(m, 12, c.muted)))
                  .child(div().child(`${m.agent_label}${m.model ? ` · ${m.model}` : ""}`))
                  .when(Boolean(m.terminal_address), el => el.child(div().child(`· ${m.terminal_address}`)))
                  .when(m.workspace_mode === "worktree" && Boolean(m.branch), el =>
                    el.child(
                      div()
                        .px(6)
                        .h(17)
                        .rounded(4)
                        .bg(c.pillBg)
                        .text_size(10.5)
                        .text_color(c.muted)
                        .truncate()
                        .max_w(150)
                        .child(`wt:${m.branch.split("/").pop()}`)
                    )
                  )
                  .child(div().flex_1())
                  .when(m.last_post_seq > 0, el => el.child(div().child(`#${m.last_post_seq}`)))
              )
          )
      )
      // Row 2: Latest Summary
      .when(Boolean(m.last_summary || m.liveTitle), el =>
        el.child(div().pl(44).truncate().text_size(12.2).text_color(c.muted).child(m.last_summary || m.liveTitle))
      )
      // Row 3: Action Chips
      .when(!isKilled && (hovered || m.state === "blocked" || m.state === "stopped"), el =>
        el.child(
          h_flex()
            .pl(44)
            .pt(2)
            .gap(5)
            .flex_wrap()
            .when(Boolean(m.terminal_address) && m.state !== "stopped", x =>
              x
                .child(actionChip(`act-peek-${m.name}`, "Peek", "Floating live terminal preview", (_e, cx) => this.memberAction("peek", m, cx)))
                .child(actionChip(`act-keep-${m.name}`, m.hasPane ? "Focus" : "Tab", "Keep terminal open as a tab", (_e, cx) => this.memberAction("keep", m, cx)))
                .child(actionChip(`act-steer-${m.name}`, "Steer", "Send direct off-board terminal message", (_e, cx) => this.memberAction("steer", m, cx)))
            )
            .child(actionChip(`act-handoff-${m.name}`, "Handoff Doc", "Open .herdr-swarm/ handoff checkpoint", (_e, cx) => this.memberAction("handoff", m, cx)))
            .child(actionChip(`act-at-${m.name}`, "@Board", "Mention on shared board", (_e, cx) => this.prefillMention(m.name, cx)))
            .when(m.agent_key !== "human", x =>
              x.child(actionChip(`act-switch-${m.name}`, "Switch Engine", "Hot-swap CLI agent (auto-snapshots git checkpoint into handoff doc)", (_e, cx) => this.memberAction("switch", m, cx)))
            )
            .child(actionChip(`act-diff-${m.name}`, "Diff", "Inspect workspace git diff", (_e, cx) => this.memberAction("diff", m, cx)))
            .when(m.state === "stopped" && m.agent_key !== "human", x =>
              x.child(actionChip(`act-revive-${m.name}`, "Revive", "Respawn in same worktree with handoff doc", (_e, cx) => this.memberAction("revive", m, cx)))
            )
            .when(m.role !== "coordinator", x =>
              x.child(actionChip(`act-kill-${m.name}`, "Retire", "End terminal & clean worktree if clean", (_e, cx) => this.memberAction("kill", m, cx), true))
            )
        )
      );
  }

  renderMembersPane(c, members) {
    const coord = members.filter(m => m.role === "coordinator" && m.lifecycle !== "killed");
    const active = members.filter(m => m.role !== "coordinator" && m.lifecycle !== "killed" && (m.state === "working" || m.state === "blocked"));
    const standing = members.filter(m => m.role !== "coordinator" && m.lifecycle !== "killed" && m.state === "waiting");
    const retired = members.filter(m => m.lifecycle === "killed" || (m.role !== "coordinator" && m.state === "stopped"));
    const sw = this.detail?.swarm;
    const hasVerifier = members.some(m => m.role === "verifier" && m.lifecycle !== "killed");

    const groupTitle = (label, count) =>
      h_flex()
        .pt(6)
        .pb(2)
        .items_center()
        .justify_between()
        .text_size(12)
        .font_medium()
        .text_color(c.dim)
        .child(label)
        .child(String(count));

    return v_flex()
      .id("members-scroll")
      .flex_1()
      .min_w(0)
      .min_h(0)
      .px(16)
      .py(14)
      .gap(8)
      .bg(c.bg)
      .overflow_y_scrollbar()
      // Quick actions row
      .child(
        h_flex()
          .gap(7)
          .flex_wrap()
          .child(
            div()
              .id("quick-add-worker")
              .px(10)
              .h(27)
              .rounded(7)
              .bg(c.card)
              .border(1)
              .border_color(c.border)
              .text_size(12)
              .text_color(c.fg)
              .flex()
              .items_center()
              .cursor_pointer()
              .hover(s => s.bg(c.cardHover))
              .on_click((_e, cx) => this.openAddMemberDrawer("worker", cx))
              .child("+ Add Worker")
          )
          .when(!hasVerifier, el =>
            el.child(
              div()
                .id("quick-add-verifier")
                .px(10)
                .h(27)
                .rounded(7)
                .bg(c.card)
                .border(1)
                .border_color(c.border)
                .text_size(12)
                .text_color(c.blue)
                .flex()
                .items_center()
                .cursor_pointer()
                .hover(s => s.bg(c.cardHover))
                .on_click((_e, cx) => this.openAddMemberDrawer("verifier", cx))
                .child("+ Add @verifier")
            )
          )
          .child(
            div()
              .id("quick-open-docs")
              .px(10)
              .h(27)
              .rounded(7)
              .bg(c.card)
              .border(1)
              .border_color(c.border)
              .text_size(12)
              .text_color(c.muted)
              .flex()
              .items_center()
              .cursor_pointer()
              .hover(s => s.bg(c.cardHover).text_color(c.fg))
              .on_click((_e, cx) => this.openDocsDrawer("CONTEXT.md", cx))
              .child("Worktree Docs")
          )
          .when(Boolean(sw) && sw.status === "active", el =>
            el.child(
              div()
                .id("quick-complete-swarm")
                .px(10)
                .h(27)
                .rounded(7)
                .bg(c.bg)
                .border(1)
                .border_color(c.border)
                .text_size(12)
                .text_color(c.green)
                .flex()
                .items_center()
                .cursor_pointer()
                .hover(s => s.bg(c.greenSoft))
                .on_click((_e, cx) => this.setSwarmStatus("completed", cx))
                .child("Mark Complete")
            )
          )
      )
      .when(coord.length > 0, el => el.child(groupTitle("Coordinator", coord.length)).children(coord.map(m => this.renderMemberCard(c, m))))
      .when(active.length > 0, el => el.child(groupTitle("Active", active.length)).children(active.map(m => this.renderMemberCard(c, m))))
      .when(standing.length > 0, el => el.child(groupTitle("Standing by (Zero-Token Idle)", standing.length)).children(standing.map(m => this.renderMemberCard(c, m))))
      .when(retired.length > 0, el =>
        el
          .child(
            h_flex()
              .id("toggle-retired")
              .pt(8)
              .pb(2)
              .items_center()
              .justify_between()
              .text_size(12)
              .font_medium()
              .text_color(c.dim)
              .cursor_pointer()
              .on_click((_e, cx) => { this.foldedRetired = !this.foldedRetired; cx.notify(); })
              .child(`Stopped / Retired ${this.foldedRetired ? "▸" : "▾"}`)
              .child(String(retired.length))
          )
          .when(!this.foldedRetired, x => x.children(retired.map(m => this.renderMemberCard(c, m))))
      );
  }

  // ---------------------------------------------------------------------------
  // Tab 4: Graph (1:1 Antigravity Swarm Graph — Timeline Slider + Hive Honeycomb + Mentions + Legend)
  // ---------------------------------------------------------------------------

  renderGraphPane(c, members) {
    const allPosts = this.detail?.posts ?? [];
    const snap = this.computeGraphSnapshot(members);
    const { maxSeq, curSeq, isLive } = snap;
    const zoom = Number(settings()?.zoom) || 1;
    const logicalW = Math.max(340, Math.floor(this.width / zoom));

    const ctrlIconBtn = (id, iconPath, tip, onClick, highlighted = false) =>
      div()
        .id(id)
        .size(28)
        .rounded(7)
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .cursor_pointer()
        .bg(highlighted ? c.cardRaised : c.bg)
        .border(1)
        .border_color(highlighted ? c.border : c.bg)
        .hover(s => s.bg(c.cardHover))
        .tooltip(tip)
        .on_click(onClick)
        .child(svg(iconPath).size(13).text_color(highlighted ? c.fg : c.muted));

    return v_flex()
      .id("graph-root")
      .flex_1()
      .min_h(0)
      .bg(c.bg)
      // Row 1: Timeline Playback Bar with real draggable GPUI Slider
      .child(
        h_flex()
          .px(16)
          .pt(12)
          .pb(8)
          .gap(6)
          .flex_none()
          .items_center()
          .child(
            ctrlIconBtn("rp-first", "mods/swarm/skip-start.svg", "Jump to post #1", (_e, cx) => {
              this.stopPlayback();
              this.setReplaySeq(maxSeq ? 1 : null, cx);
            })
          )
          .child(
            ctrlIconBtn("rp-prev", "mods/swarm/chev-left.svg", "Previous post", (_e, cx) => {
              this.stopPlayback();
              this.setReplaySeq(Math.max(1, curSeq - 1), cx);
            })
          )
          .child(
            ctrlIconBtn(
              "rp-play",
              this.replayPlaying ? "mods/swarm/pause.svg" : "mods/swarm/play.svg",
              this.replayPlaying ? "Pause replay (Space)" : "Play timeline replay (Space)",
              (_e, cx) => this.togglePlayback(cx),
              true
            )
          )
          .child(
            ctrlIconBtn("rp-next", "mods/swarm/chev-right.svg", "Next post", (_e, cx) => {
              this.stopPlayback();
              const next = curSeq + 1;
              this.setReplaySeq(next >= maxSeq ? null : next, cx);
            })
          )
          .child(
            div()
              .flex_1()
              .px(8)
              .child(
                Slider.new(this.replaySlider).child(
                  SliderTrack.new(this.replaySlider)
                    .flex()
                    .items_center()
                    .h(24)
                    .w_full()
                    .cursor_pointer()
                    .child(
                      SliderIndicator.new(this.replaySlider)
                        .relative()
                        .w_full()
                        .h(3.5)
                        .rounded(2)
                        .bg(c.trackBg)
                        .range_style(fill => fill.rounded(2).bg(c.trackFill))
                        .child(
                          SliderThumb.new(this.replaySlider)
                            .id("replay-thumb")
                            .size(11)
                            .rounded(6)
                            .bg(c.fg)
                            .ml(-5.5)
                            .mt(-3.75)
                        )
                    )
                )
              )
          )
          .child(
            h_flex()
              .id("rp-live")
              .px(6)
              .h(24)
              .gap(5)
              .rounded(6)
              .flex_none()
              .items_center()
              .cursor_pointer()
              .hover(s => s.bg(c.cardHover))
              .on_click((_e, cx) => {
                this.stopPlayback();
                this.setReplaySeq(null, cx);
              })
              .child(div().size(7).rounded(4).bg(isLive ? c.green : c.dim))
              .child(div().text_size(12.5).text_color(isLive ? c.fg : c.muted).child(isLive ? "Live" : `#${curSeq}`))
          )
      )
      // Row 2: Stats ("122 posts over 24h 59m") + Segmented Hive/Mentions Toggle + Pacing + Speed
      .child(
        h_flex()
          .px(16)
          .pb(10)
          .gap(10)
          .flex_none()
          .items_center()
          .child(
            h_flex()
              .gap(5)
              .items_center()
              .flex_1()
              .min_w(0)
              .child(
                div()
                  .text_size(13)
                  .font_semibold()
                  .text_color(c.fg)
                  .child(isLive ? `${maxSeq} posts` : `${curSeq} / ${maxSeq} posts`)
              )
              .child(div().truncate().text_size(12.5).text_color(c.dim).child(formatDurationSpan(allPosts)))
          )
          // Hive | Mentions segmented pill
          .child(
            h_flex()
              .p(2)
              .rounded(8)
              .border(1)
              .border_color(c.border)
              .bg(c.card)
              .flex_none()
              .child(
                div()
                  .id("graph-mode-hive")
                  .px(11)
                  .h(24)
                  .rounded(6)
                  .flex()
                  .items_center()
                  .cursor_pointer()
                  .bg(this.graphMode === "hive" ? c.cardRaised : c.card)
                  .text_size(12)
                  .font_medium()
                  .text_color(this.graphMode === "hive" ? c.fg : c.muted)
                  .on_click((_e, cx) => { this.graphMode = "hive"; cx.notify(); })
                  .child("Hive")
              )
              .child(
                div()
                  .id("graph-mode-mentions")
                  .px(11)
                  .h(24)
                  .rounded(6)
                  .flex()
                  .items_center()
                  .cursor_pointer()
                  .bg(this.graphMode === "mentions" ? c.cardRaised : c.card)
                  .text_size(12)
                  .font_medium()
                  .text_color(this.graphMode === "mentions" ? c.fg : c.muted)
                  .on_click((_e, cx) => { this.graphMode = "mentions"; cx.notify(); })
                  .child("Mentions")
              )
          )
          // Pacing selector
          .when(logicalW >= 460, el =>
            el.child(
              h_flex()
                .id("rp-pacing")
                .px(8)
                .h(26)
                .gap(5)
                .rounded(6)
                .flex_none()
                .items_center()
                .cursor_pointer()
                .hover(s => s.bg(c.cardHover))
                .on_click((_e, cx) => {
                  this.replayPacing = this.replayPacing === "even" ? "realtime" : "even";
                  cx.notify();
                })
                .child(div().text_size(12).text_color(c.muted).child(this.replayPacing === "even" ? "Even pacing" : "Real time"))
                .child(svg("mods/swarm/chev-down.svg").size(11).text_color(c.dim))
            )
          )
          // Speed cycler
          .child(
            div()
              .id("rp-speed")
              .px(7)
              .h(26)
              .rounded(6)
              .flex_none()
              .flex()
              .items_center()
              .cursor_pointer()
              .text_size(12)
              .text_color(c.muted)
              .hover(s => s.bg(c.cardHover).text_color(c.fg))
              .on_click((_e, cx) => {
                const speeds = [1, 2, 4, 0.5];
                const next = speeds[(speeds.indexOf(this.replaySpeed) + 1) % speeds.length];
                this.replaySpeed = next;
                cx.notify();
              })
              .child(`${this.replaySpeed}×`)
          )
      )
      // Main Graph Canvas (Scrollable)
      .child(
        v_flex()
          .id("graph-scroll")
          .flex_1()
          .min_h(0)
          .items_center()
          .overflow_y_scrollbar()
          .when(this.graphMode === "hive", el => el.child(this.renderHiveCanvas(c, members, snap, logicalW)))
          .when(this.graphMode === "mentions", el => el.child(this.renderMentionsCanvas(c, members, snap, logicalW)))
      )
      // Current Replay Post Callout (shown when scrubbing or when a hex is selected)
      .when((!isLive && Boolean(snap.latestPost)) || Boolean(this.selectedHexId), el =>
        el.child(this.renderGraphSelectionBar(c, members, snap))
      )
      // Exact Antigravity Bottom Legend Bar
      .child(
        h_flex()
          .px(16)
          .py(11)
          .gap(18)
          .flex_none()
          .items_center()
          .border_t(1)
          .border_color(c.borderSubtle)
          .child(
            h_flex()
              .gap(7)
              .items_center()
              .child(div().w(16).h(2).rounded(1).bg(c.green))
              .child(div().text_size(12).text_color(c.muted).child("Tasks done"))
          )
          .child(
            h_flex()
              .gap(7)
              .items_center()
              .child(div().w(16).h(2).rounded(1).bg(c.blue))
              .child(div().text_size(12).text_color(c.muted).child("Message just sent"))
          )
          .child(
            h_flex()
              .gap(7)
              .items_center()
              .child(
                h_flex()
                  .gap(2)
                  .items_center()
                  .child(div().w(4).h(2).bg(c.amber))
                  .child(div().w(4).h(2).bg(c.amber))
                  .child(div().text_size(9).text_color(c.amber).child("▶"))
              )
              .child(div().text_size(12).text_color(c.muted).child("Waiting on"))
          )
      );
  }

  renderHiveCanvas(c, members, snap, logicalW) {
    const { threads, doneTotal, taskTotal, justSentHexEdges, waitingHexEdges } = snap;
    const memberMap = new Map(members.map(m => [m.name, m]));
    const visibleThreads = threads.slice(0, 6);

    const canvasW = Math.max(320, Math.min(720, logicalW - 24));
    const widthDivisor = visibleThreads.length <= 2 ? 3.85 : 5.12;
    const R = Math.max(64, Math.min(116, Math.floor((canvasW - 24) / widthDivisor)));
    const hexH = Math.sqrt(3) * R;
    const gap = Math.max(12, Math.round(R * 0.14));
    const D = hexH + gap;

    // Exact Antigravity honeycomb neighbor angles (flat-top hex grid):
    // 0: Top (-90°), 1: Bottom-Right (+30°), 2: Bottom-Left (+150°), 3: Top-Right (-30°), 4: Top-Left (-150°), 5: Bottom (+90°)
    const slotAnglesDeg = [-90, 30, 150, -30, -150, 90];

    // Place nodes around (0, 0) first, then optically center the entire honeycomb bounding box!
    const rawCoords = [{ id: "coordinator", x: 0, y: 0 }];
    visibleThreads.forEach((th, idx) => {
      const rad = (slotAnglesDeg[idx] * Math.PI) / 180;
      rawCoords.push({ id: th.id, x: D * Math.cos(rad), y: D * Math.sin(rad) });
    });
    const minX = Math.min(...rawCoords.map(p => p.x - R));
    const maxX = Math.max(...rawCoords.map(p => p.x + R));
    const minY = Math.min(...rawCoords.map(p => p.y - hexH / 2));
    const maxY = Math.max(...rawCoords.map(p => p.y + hexH / 2));
    const spanY = maxY - minY;
    const padY = 22;
    const canvasH = Math.round(spanY + padY * 2);
    const shiftX = canvasW / 2 - (minX + maxX) / 2;
    const shiftY = padY - minY;

    const hexNodes = [];
    const coordDone = taskTotal > 0 && doneTotal === taskTotal;
    const coordJustSent = justSentHexEdges.some(e => e.from === "coordinator" || e.to === "coordinator");
    const coordBlocked = members.some(m => m.role === "coordinator" && m.state === "blocked");
    const coordPos = {
      id: "coordinator",
      cx: shiftX,
      cy: shiftY,
      isCoordinator: true,
      fill: coordBlocked ? c.amberHexFill : coordDone ? c.greenHexFill : coordJustSent ? c.blueHexFill : c.hexFillIdle,
      stroke: coordBlocked ? c.amber : coordJustSent && !coordDone ? c.blue : coordDone ? c.green : c.hexBorderIdle,
    };
    hexNodes.push(coordPos);

    const posById = new Map([["coordinator", coordPos]]);
    visibleThreads.forEach((th, idx) => {
      const rad = (slotAnglesDeg[idx] * Math.PI) / 180;
      const cx = shiftX + D * Math.cos(rad);
      const cy = shiftY + D * Math.sin(rad);
      const thJustSent = justSentHexEdges.some(e => e.from === th.id || e.to === th.id);
      const thWaiting = waitingHexEdges.some(e => e.from === th.id || e.to === th.id);
      const fill =
        th.status === "blocked" || thWaiting
          ? c.amberHexFill
          : thJustSent && th.status !== "done"
          ? c.blueHexFill
          : th.status === "done"
          ? c.greenHexFill
          : c.hexFillIdle;
      const stroke =
        th.status === "blocked"
          ? c.amber
          : thJustSent
          ? c.blue
          : th.status === "done"
          ? c.green
          : thWaiting
          ? c.amber
          : c.hexBorderIdle;
      const node = { id: th.id, cx, cy, isCoordinator: false, thread: th, fill, stroke };
      hexNodes.push(node);
      posById.set(th.id, node);
    });

    // Vector layer: painted hexagons + arrows
    const vectorChildren = [];
    for (const node of hexNodes) {
      const pts = hexPolygonPoints(node.cx, node.cy, R);
      const fillEl = paintPath(buildPolygonFill(pts), node.fill);
      if (fillEl) vectorChildren.push(fillEl.absolute().inset_0());
      const strokeW = this.selectedHexId === node.id ? 2.8 : 2.0;
      const strokeEl = paintPath(buildPolygonStroke(pts, strokeW), node.stroke);
      if (strokeEl) vectorChildren.push(strokeEl.absolute().inset_0());
    }

    // Waiting-on dashed amber arrows
    for (const edge of waitingHexEdges) {
      const a = posById.get(edge.from);
      const b = posById.get(edge.to);
      if (!a || !b) continue;
      const dx = b.cx - a.cx;
      const dy = b.cy - a.cy;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const { line, head } = buildArrowPaths(
        a.cx + ux * (R * 0.76),
        a.cy + uy * (R * 0.76),
        b.cx - ux * (R * 0.82),
        b.cy - uy * (R * 0.82),
        1.9,
        true,
        7.5
      );
      const lineEl = paintPath(line, c.amber);
      const headEl = paintPath(head, c.amber);
      if (lineEl) vectorChildren.push(lineEl.absolute().inset_0());
      if (headEl) vectorChildren.push(headEl.absolute().inset_0());
    }

    // Message-just-sent solid blue arrows
    for (const edge of justSentHexEdges) {
      const a = posById.get(edge.from);
      const b = posById.get(edge.to);
      if (!a || !b) continue;
      const dx = b.cx - a.cx;
      const dy = b.cy - a.cy;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const { line, head } = buildArrowPaths(
        a.cx + ux * (R * 0.76),
        a.cy + uy * (R * 0.76),
        b.cx - ux * (R * 0.82),
        b.cy - uy * (R * 0.82),
        2.3,
        false,
        8.5
      );
      const lineEl = paintPath(line, c.blue);
      const headEl = paintPath(head, c.blue);
      if (lineEl) vectorChildren.push(lineEl.absolute().inset_0());
      if (headEl) vectorChildren.push(headEl.absolute().inset_0());
    }

    // Interactive Hex Overlay Content (Queen Bee & Worker Clusters)
    const compactHex = R < 78;
    const overlayChildren = hexNodes.map(node => {
      const boxW = Math.round(R * 1.48);
      const boxH = Math.round(hexH * 0.86);
      const left = Math.round(node.cx - boxW / 2);
      const top = Math.round(node.cy - boxH / 2);

      if (node.isCoordinator) {
        const queenSize = compactHex ? 34 : 50;
        return v_flex()
          .id("hive-hex-coordinator")
          .absolute()
          .left(left)
          .top(top)
          .w(boxW)
          .h(boxH)
          .items_center()
          .justify_center()
          .gap(compactHex ? 3 : 6)
          .cursor_pointer()
          .on_click((_e, cx) => {
            this.selectedHexId = this.selectedHexId === "coordinator" ? "" : "coordinator";
            cx.notify();
          })
          .child(image("mods/swarm/bee-queen.svg").w(queenSize).h(queenSize).flex_none())
          .child(
            div()
              .text_size(compactHex ? 11.5 : 13.5)
              .font_semibold()
              .text_color(c.fg)
              .child("Coordinator")
          )
          .child(
            div()
              .text_size(compactHex ? 10 : 12)
              .text_color(c.muted)
              .child(`${doneTotal} of ${taskTotal} done`)
          );
      }

      const th = node.thread;
      const thMembers = (th.members || []).map(mn => memberMap.get(mn) || { name: mn, role: "worker" });
      const maxShown = compactHex ? 3 : 5;
      const shown = thMembers.slice(0, maxShown);
      const overflow = Math.max(0, thMembers.length - maxShown);
      const row1 = shown.slice(0, 3);
      const row2 = shown.slice(3, 5);
      const beeSz = shown.length === 1 ? (compactHex ? 24 : 32) : compactHex ? 18 : 24;

      const miniBee = m => {
        const isMutedBee = m.lifecycle === "killed" || (th.status === "done" && m.state !== "working");
        return v_flex()
          .items_center()
          .gap(2)
          .w(shown.length === 1 ? boxW - 14 : Math.floor((boxW - 14) / Math.min(3, Math.max(1, row1.length))))
          .child(image(memberBeePath(m, isMutedBee)).w(beeSz).h(beeSz).flex_none())
          .child(
            div()
              .w_full()
              .truncate()
              .text_center()
              .text_size(compactHex ? 8.5 : 10)
              .text_color(c.dim)
              .child(truncateText(m.name, shown.length === 1 ? 14 : 9))
          );
      };

      return v_flex()
        .id(`hive-hex-${th.id}`)
        .absolute()
        .left(left)
        .top(top)
        .w(boxW)
        .h(boxH)
        .px(6)
        .py(compactHex ? 4 : 8)
        .items_center()
        .justify_between()
        .cursor_pointer()
        .on_click((_e, cx) => {
          this.selectedHexId = this.selectedHexId === th.id ? "" : th.id;
          cx.notify();
        })
        // Top: Thread Title + Fraction
        .child(
          v_flex()
            .w_full()
            .items_center()
            .gap(1)
            .child(
              div()
                .w_full()
                .text_center()
                .text_size(compactHex ? 10 : 12)
                .font_semibold()
                .line_height(1.2)
                .text_color(c.fg)
                .child(truncateText(th.title, compactHex ? 16 : 26))
            )
            .child(
              div()
                .text_size(compactHex ? 9.5 : 11.5)
                .text_color(c.muted)
                .child(`${th.done_count}/${th.total_count}`)
            )
        )
        // Center/Bottom: Pixel Worker Bees + Optional +N Overflow
        .child(
          v_flex()
            .w_full()
            .flex_1()
            .items_center()
            .justify_center()
            .gap(compactHex ? 2 : 5)
            .child(
              h_flex()
                .gap(compactHex ? 3 : 6)
                .items_center()
                .justify_center()
                .children(row1.map(miniBee))
            )
            .when(row2.length > 0 || overflow > 0, el =>
              el.child(
                h_flex()
                  .gap(compactHex ? 4 : 7)
                  .items_center()
                  .justify_center()
                  .children(row2.map(miniBee))
                  .when(overflow > 0, x =>
                    x.child(
                      div()
                        .pl(2)
                        .text_size(compactHex ? 10 : 12)
                        .font_medium()
                        .text_color(c.muted)
                        .child(`+${overflow}`)
                    )
                  )
              )
            )
        );
    });

    return div()
      .id("hive-canvas")
      .relative()
      .w(canvasW)
      .h(canvasH)
      .flex_none()
      .children(vectorChildren)
      .children(overlayChildren);
  }

  renderMentionsCanvas(c, members, snap, logicalW) {
    const { edges, curSeq, sentCount, recvCount, pendingMentionFrom } = snap;
    const memberMap = new Map(members.map(m => [m.name, m]));
    const canvasW = Math.max(320, Math.min(700, logicalW - 24));
    const canvasH = Math.max(300, Math.min(410, Math.round(canvasW * 0.62)));
    const cx0 = canvasW / 2;
    const cy0 = canvasH / 2;

    const coord = members.find(m => m.role === "coordinator");
    const others = members.filter(m => m.role !== "coordinator");
    const ringR = Math.max(85, Math.min(canvasW, canvasH) * 0.36);

    const pos = new Map();
    if (coord && others.length === 2) {
      // Clean equilateral triangle so no edge passes behind Coordinator!
      pos.set(coord.name, { x: cx0, y: cy0 - ringR * 0.72, member: coord });
      pos.set(others[0].name, { x: cx0 - ringR * 0.88, y: cy0 + ringR * 0.62, member: others[0] });
      pos.set(others[1].name, { x: cx0 + ringR * 0.88, y: cy0 + ringR * 0.62, member: others[1] });
    } else {
      if (coord) {
        pos.set(coord.name, { x: cx0, y: cy0, member: coord });
      }
      others.forEach((m, i) => {
        const angle = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, others.length);
        pos.set(m.name, {
          x: cx0 + ringR * Math.cos(angle),
          y: cy0 + ringR * Math.sin(angle),
          member: m,
        });
      });
    }

    const maxEdgeCount = Math.max(1, ...edges.map(e => e.count));
    const vectorChildren = [];

    for (const edge of edges) {
      const a = pos.get(edge.from);
      const b = pos.get(edge.to);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const fresh = edge.lastSeq === curSeq && curSeq > 0;
      const isWaiting = pendingMentionFrom.get(edge.to) === edge.from && !fresh;
      const strokeW = Math.min(3.5, 1.3 + (edge.count / maxEdgeCount) * 1.9);
      const color = fresh ? c.blue : isWaiting ? c.amber : edge.lastKind === "done" ? c.green : c.hexBorderIdle;
      const { line, head } = buildArrowPaths(
        a.x + ux * 24,
        a.y + uy * 24,
        b.x - ux * 26,
        b.y - uy * 26,
        strokeW,
        isWaiting,
        7.5,
        14
      );
      const lineEl = paintPath(line, color);
      const headEl = paintPath(head, color);
      if (lineEl) vectorChildren.push(lineEl.absolute().inset_0());
      if (headEl) vectorChildren.push(headEl.absolute().inset_0());
    }

    const nodeOverlays = [...pos.entries()].map(([name, info]) => {
      const m = info.member;
      const isCoord = m.role === "coordinator";
      const boxW = 92;
      const boxH = 52;
      return v_flex()
        .id(`node-${name}`)
        .absolute()
        .left(Math.round(info.x - boxW / 2))
        .top(Math.round(info.y - boxH / 2))
        .w(boxW)
        .h(boxH)
        .items_center()
        .justify_center()
        .gap(3)
        .cursor_pointer()
        .tooltip(`@${name} (${m.agent_label}) · sent ${sentCount.get(name) ?? 0} · recv ${recvCount.get(name) ?? 0}`)
        .on_click((_e, cx) => {
          this.memberFilter = name;
          this.tab = "board";
          cx.notify();
        })
        .child(image(memberAvatarPath(m, m.lifecycle === "killed")).w(isCoord ? 34 : 28).h(isCoord ? 34 : 28).rounded(8).flex_none())
        .child(
          div()
            .px(5)
            .rounded(4)
            .bg(c.bg + "dd")
            .text_size(10.5)
            .font_medium()
            .text_color(c.fg)
            .truncate()
            .max_w(boxW)
            .child(`@${name}`)
        );
    });

    return v_flex()
      .w_full()
      .px(16)
      .pb(12)
      .gap(10)
      .items_center()
      .child(
        div()
          .id("mentions-canvas")
          .relative()
          .w(canvasW)
          .h(canvasH)
          .flex_none()
          .children(vectorChildren)
          .children(nodeOverlays)
      )
      // Ranked Edge Breakdown Cards
      .child(
        v_flex()
          .w_full()
          .gap(6)
          .children(
            edges.map(edge => {
              const fromMeta = memberMap.get(edge.from);
              const toMeta = memberMap.get(edge.to);
              const fresh = edge.lastSeq === curSeq && curSeq > 0;
              return h_flex()
                .id(`edge-${edge.from}-${edge.to}`)
                .px(11)
                .py(7)
                .gap(8)
                .rounded(8)
                .border(1)
                .border_color(fresh ? c.blue : c.border)
                .bg(c.card)
                .items_center()
                .cursor_pointer()
                .hover(s => s.bg(c.cardHover))
                .on_click((_e, cx) => {
                  this.memberFilter = edge.to;
                  this.tab = "board";
                  cx.notify();
                })
                .child(image(memberAvatarPath(fromMeta, false)).w(18).h(18).rounded(4).flex_none())
                .child(div().text_size(12).font_medium().text_color(c.fg).child(`@${edge.from}`))
                .child(div().text_size(11).text_color(fresh ? c.blue : c.dim).child("→"))
                .child(image(memberAvatarPath(toMeta, false)).w(18).h(18).rounded(4).flex_none())
                .child(div().text_size(12).font_medium().text_color(c.fg).child(`@${edge.to}`))
                .child(div().flex_1())
                .child(div().text_size(11.5).text_color(fresh ? c.blue : c.muted).child(`${edge.count}× · #${edge.lastSeq}`));
            })
          )
      );
  }

  renderGraphSelectionBar(c, members, snap) {
    const { latestPost, threads } = snap;
    const selectedThread = threads.find(t => t.id === this.selectedHexId);
    const memberMap = new Map(members.map(m => [m.name, m]));

    if (selectedThread) {
      const firstMember = (selectedThread.members || []).map(n => memberMap.get(n)).find(Boolean);
      return h_flex()
        .px(16)
        .py(8)
        .gap(10)
        .flex_none()
        .items_center()
        .bg(c.card)
        .border_t(1)
        .border_color(c.borderSubtle)
        .child(div().size(7).rounded(4).bg(selectedThread.status === "done" ? c.green : c.blue))
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .child(div().truncate().text_size(12.5).font_semibold().text_color(c.fg).child(`${selectedThread.title} (${selectedThread.done_count}/${selectedThread.total_count})`))
            .child(div().truncate().text_size(11.5).text_color(c.muted).child((selectedThread.members || []).map(n => `@${n}`).join(", ") || selectedThread.description))
        )
        .when(Boolean(firstMember), el =>
          el.child(
            div()
              .id("hex-bar-board")
              .px(8)
              .h(23)
              .rounded(6)
              .bg(c.cardRaised)
              .border(1)
              .border_color(c.border)
              .text_size(11)
              .text_color(c.fg)
              .flex()
              .items_center()
              .cursor_pointer()
              .on_click((_e, cx) => {
                this.memberFilter = firstMember.name;
                this.tab = "board";
                cx.notify();
              })
              .child("Filter Board")
          )
        )
        .child(
          div()
            .id("hex-bar-close")
            .text_size(12)
            .text_color(c.dim)
            .cursor_pointer()
            .on_click((_e, cx) => { this.selectedHexId = ""; cx.notify(); })
            .child("✕")
        );
    }

    if (this.selectedHexId === "coordinator") {
      const coord = members.find(m => m.role === "coordinator");
      return h_flex()
        .px(16)
        .py(8)
        .gap(10)
        .flex_none()
        .items_center()
        .bg(c.card)
        .border_t(1)
        .border_color(c.borderSubtle)
        .child(image("mods/swarm/avatar-queen.svg").w(24).h(24).rounded(6).flex_none())
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .child(div().text_size(12.5).font_semibold().text_color(c.fg).child(`Coordinator (${coord?.agent_label || "Human"})`))
            .child(div().truncate().text_size(11.5).text_color(c.muted).child(coord?.last_summary || this.detail?.swarm?.goal || ""))
        )
        .when(Boolean(coord?.terminal_address), el =>
          el.child(
            div()
              .id("hex-coord-peek")
              .px(8)
              .h(23)
              .rounded(6)
              .bg(c.cardRaised)
              .border(1)
              .border_color(c.border)
              .text_size(11)
              .text_color(c.fg)
              .flex()
              .items_center()
              .cursor_pointer()
              .on_click(() => run("terminal.peek", { terminal: coord.terminal_address }))
              .child("Peek")
          )
        )
        .child(
          div()
            .id("hex-bar-close")
            .text_size(12)
            .text_color(c.dim)
            .cursor_pointer()
            .on_click((_e, cx) => { this.selectedHexId = ""; cx.notify(); })
            .child("✕")
        );
    }

    if (latestPost) {
      return h_flex()
        .px(16)
        .py(8)
        .gap(8)
        .flex_none()
        .items_center()
        .bg(c.card)
        .border_t(1)
        .border_color(c.borderSubtle)
        .child(div().text_size(11.5).font_semibold().text_color(c.blue).child(`#${latestPost.seq}`))
        .child(div().text_size(12).font_semibold().text_color(c.fg).child(`@${latestPost.sender}`))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(c.muted).child(latestPost.body.replace(/\s+/g, " ")));
    }
    return div();
  }

  // ---------------------------------------------------------------------------
  // Drawers: Worktree Docs (.herdr-swarm/), New Swarm, Add Member, Steer, Switch Engine, Diff
  // ---------------------------------------------------------------------------

  renderDocsDrawer(c) {
    const docs = this.detail?.docs || {};
    const handoffs = docs.handoffs || [];
    const tabs = [
      { id: "CONTEXT.md", label: "CONTEXT.md", body: docs.context_md || "(No CONTEXT.md yet)" },
      { id: "DECISIONS.md", label: "DECISIONS.md", body: docs.decisions_md || "(No DECISIONS.md yet)" },
      { id: "INDEX.md", label: "INDEX.md", body: docs.index_md || "(No INDEX.md yet)" },
      ...handoffs.map(h => ({
        id: h.filename,
        label: `@${h.member}`,
        body: h.content || "",
      })),
    ];
    const current = tabs.find(t => t.id === this.activeDocTab) || tabs[0];

    return v_flex()
      .id("drawer-docs")
      .flex_1()
      .min_h(0)
      .bg(c.bg)
      .child(
        h_flex()
          .px(16)
          .py(11)
          .gap(8)
          .items_center()
          .border_b(1)
          .border_color(c.borderSubtle)
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .gap(2)
              .child(div().font_semibold().text_size(13.5).text_color(c.fg).child("Worktree Context & Handoffs (.herdr-swarm/)"))
              .child(div().truncate().text_size(11).text_color(c.dim).child("Mirrored across all Herdr worktrees (git info/exclude clean) · KV-cache-friendly progressive handoff"))
          )
          .child(
            div()
              .id("close-docs-drawer")
              .px(9)
              .h(24)
              .rounded(6)
              .bg(c.cardRaised)
              .text_size(11.5)
              .text_color(c.fg)
              .flex()
              .items_center()
              .cursor_pointer()
              .on_click((_e, cx) => { this.drawer = null; cx.notify(); })
              .child("Back")
          )
      )
      .child(
        h_flex()
          .id("docs-tab-strip")
          .h(42)
          .px(16)
          .gap(6)
          .flex_none()
          .items_center()
          .overflow_x_scrollbar()
          .border_b(1)
          .border_color(c.borderSubtle)
          .children(
            tabs.map(tb => {
              const on = tb.id === current.id;
              return div()
                .id(`doc-tab-${tb.id.replace(/[^a-z0-9]/gi, "-")}`)
                .px(9)
                .h(24)
                .rounded(6)
                .flex_none()
                .flex()
                .items_center()
                .cursor_pointer()
                .border(1)
                .border_color(on ? c.blue : c.border)
                .bg(on ? c.blueSoft : c.card)
                .text_size(11.5)
                .text_color(on ? c.fg : c.muted)
                .on_click((_e, cx) => { this.activeDocTab = tb.id; cx.notify(); })
                .child(tb.label);
            })
          )
      )
      .child(
        v_flex()
          .id("docs-body-scroll")
          .flex_1()
          .min_h(0)
          .p(16)
          .overflow_y_scrollbar()
          .child(
            div()
              .text_size(13)
              .line_height(1.55)
              .text_color(c.body)
              .child(
                TextView.markdown(`doc-md-${this.selectedSwarmId}-${current.id}`, current.body)
                  .raw_html(false)
                  .selectable(true)
                  .scrollable(false)
              )
          )
      )
      .when(current.id !== "INDEX.md", el =>
        el.child(
          h_flex()
            .px(14)
            .py(10)
            .gap(8)
            .flex_none()
            .bg(c.card)
            .border_t(1)
            .border_color(c.borderSubtle)
            .child(
              Input.new(this.docAppendInput)
                .flex_1()
                .h(32)
                .px(10)
                .items_center()
                .rounded(7)
                .border(1)
                .border_color(c.border)
                .bg(c.inputBg)
                .text_size(12.5)
                .text_color(c.fg)
            )
            .child(
              div()
                .id("btn-append-doc")
                .px(12)
                .h(32)
                .rounded(7)
                .bg(c.solid)
                .text_color(c.solidFg)
                .text_size(12)
                .font_medium()
                .flex()
                .items_center()
                .cursor_pointer()
                .on_click((_e, cx) => this.submitDocAppend(cx))
                .child(current.id === "DECISIONS.md" ? "+ Decision" : "+ Append")
            )
        )
      );
  }

  renderAgentGrid(c, selectedKey, onPick, prefix) {
    return h_flex()
      .gap(6)
      .flex_wrap()
      .children(
        this.knownAgents.map(ag => {
          const on = selectedKey === ag.key;
          return h_flex()
            .id(`${prefix}-${ag.key}`)
            .h(29)
            .px(9)
            .gap(6)
            .rounded(7)
            .items_center()
            .cursor_pointer()
            .border(1)
            .border_color(on ? c.blue : c.border)
            .bg(on ? c.blueSoft : c.card)
            .when(!ag.installed && !on, el => el.opacity(0.55))
            .hover(s => s.bg(c.cardHover).opacity(1))
            .on_click((_e, cx) => onPick(ag.key, cx))
            .when(Boolean(ag.icon), el => el.child(agentIcon(ag, 13, on ? c.fg : c.muted)))
            .child(div().text_size(12).text_color(on ? c.fg : c.muted).child(ag.label))
            .when(!ag.installed, el => el.child(div().text_size(10).text_color(c.dim).child("not found")));
        })
      );
  }

  renderNewSwarmDrawer(c) {
    const space = spaces().find(s => s.active);
    const spaceAgents = liveAgents().filter(a => a.space === space?.id);
    const modeChip = (id, label) => {
      const on = this.coordMode === id;
      return div()
        .id(`coord-mode-${id}`)
        .px(10)
        .h(26)
        .rounded(7)
        .border(1)
        .border_color(on ? c.blue : c.border)
        .bg(on ? c.blueSoft : c.card)
        .text_size(12)
        .text_color(on ? c.fg : c.muted)
        .flex()
        .items_center()
        .cursor_pointer()
        .on_click((_e, cx) => { this.coordMode = id; cx.notify(); })
        .child(label);
    };

    return v_flex()
      .id("drawer-new-swarm")
      .flex_1()
      .min_h(0)
      .p(16)
      .gap(11)
      .overflow_y_scrollbar()
      .bg(c.bg)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(div().font_semibold().text_size(14).text_color(c.fg).child("Create Heterogeneous Swarm"))
          .child(
            div()
              .id("cancel-new-swarm")
              .text_size(12)
              .text_color(c.muted)
              .cursor_pointer()
              .hover(s => s.text_color(c.fg))
              .on_click((_e, cx) => { this.drawer = null; cx.notify(); })
              .child("Back")
          )
      )
      .child(div().text_size(12).text_color(c.dim).child("Coordinate Claude Code, Codex, Pi, Antigravity & Grok across Herdr git worktrees with .herdr-swarm/ doc handoffs."))
      .child(
        Input.new(this.swarmTitleInput)
          .h(34)
          .px(10)
          .items_center()
          .rounded(7)
          .border(1)
          .border_color(c.border)
          .bg(c.inputBg)
          .text_color(c.fg)
      )
      .child(
        Textarea.new(this.swarmGoalInput)
          .h(92)
          .p(10)
          .rounded(7)
          .border(1)
          .border_color(c.border)
          .bg(c.inputBg)
          .text_color(c.fg)
      )
      .child(div().text_size(11.5).font_medium().text_color(c.dim).child("Coordinator"))
      .child(
        h_flex()
          .gap(6)
          .flex_wrap()
          .when(spaceAgents.length > 0, el => el.child(modeChip("existing", "Bind Current Space Agent")))
          .child(modeChip("spawn", "Spawn Coordinator"))
          .child(modeChip("human", "Manual Orchestration"))
      )
      .when(this.coordMode === "existing" && spaceAgents.length > 0, el =>
        el.child(
          v_flex()
            .gap(5)
            .children(
              spaceAgents.map(a => {
                const on = this.coordAddress === a.address;
                return h_flex()
                  .id(`pick-existing-${a.address}`)
                  .h(30)
                  .px(10)
                  .gap(8)
                  .rounded(7)
                  .items_center()
                  .cursor_pointer()
                  .border(1)
                  .border_color(on ? c.blue : c.border)
                  .bg(on ? c.blueSoft : c.card)
                  .on_click((_e, cx) => { this.coordAddress = a.address; cx.notify(); })
                  .when(Boolean(a.program?.icon), x => x.child(agentIcon(a.program, 14, c.fg)))
                  .child(div().flex_1().truncate().text_size(12.5).text_color(c.fg).child(`${a.program?.name || a.app || "Agent"} · ${a.address}`))
                  .child(div().text_size(11).text_color(c.dim).child(a.status));
              })
            )
        )
      )
      .when(this.coordMode === "spawn", el =>
        el.child(this.renderAgentGrid(c, this.coordAgent, (key, cx) => { this.coordAgent = key; cx.notify(); }, "coord-ag"))
      )
      .child(
        h_flex()
          .pt(6)
          .justify_end()
          .child(
            div()
              .id("btn-create-swarm")
              .px(16)
              .h(34)
              .rounded(8)
              .bg(c.solid)
              .text_color(c.solidFg)
              .text_size(12.5)
              .font_semibold()
              .flex()
              .items_center()
              .cursor_pointer()
              .on_click((_e, cx) => this.submitCreateSwarm(cx))
              .child(this.busy ? "Creating…" : "Create Swarm")
          )
      );
  }

  renderAddMemberDrawer(c) {
    const chip = (id, label, on, onClick) =>
      div()
        .id(id)
        .px(10)
        .h(26)
        .rounded(7)
        .border(1)
        .border_color(on ? c.blue : c.border)
        .bg(on ? c.blueSoft : c.card)
        .text_size(12)
        .text_color(on ? c.fg : c.muted)
        .flex()
        .items_center()
        .cursor_pointer()
        .on_click(onClick)
        .child(label);

    return v_flex()
      .id("drawer-add-member")
      .flex_1()
      .min_h(0)
      .p(16)
      .gap(10)
      .overflow_y_scrollbar()
      .bg(c.bg)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(div().font_semibold().text_size(14).text_color(c.fg).child("Spawn Heterogeneous Member"))
          .child(
            div()
              .id("cancel-add-member")
              .text_size(12)
              .text_color(c.muted)
              .cursor_pointer()
              .hover(s => s.text_color(c.fg))
              .on_click((_e, cx) => { this.drawer = null; cx.notify(); })
              .child("Back")
          )
      )
      .child(div().text_size(11.5).font_medium().text_color(c.dim).child("1. Role"))
      .child(
        h_flex()
          .gap(6)
          .flex_wrap()
          .child(chip("role-worker", "Worker", this.newMemberRole === "worker", (_e, cx) => {
            this.newMemberRole = "worker";
            this.newMemberWorkspace = "worktree";
            cx.notify();
          }))
          .child(chip("role-verifier", "Verifier", this.newMemberRole === "verifier", (_e, cx) => {
            this.newMemberRole = "verifier";
            if (!this.memberNameInput.value().trim()) this.memberNameInput.set_value("verifier");
            this.newMemberWorkspace = "inherit";
            cx.notify();
          }))
          .child(chip("role-monitor", "Monitor", this.newMemberRole === "monitor", (_e, cx) => {
            this.newMemberRole = "monitor";
            if (!this.memberNameInput.value().trim()) this.memberNameInput.set_value("monitor");
            this.newMemberWorkspace = "inherit";
            cx.notify();
          }))
      )
      .child(div().text_size(11.5).font_medium().text_color(c.dim).child("2. CLI Agent Engine"))
      .child(
        this.renderAgentGrid(c, this.newMemberAgent, (key, cx) => {
          this.newMemberAgent = key;
          cx.notify();
        }, "mem-ag")
      )
      .child(
        h_flex()
          .gap(8)
          .child(
            Input.new(this.memberNameInput)
              .flex_1()
              .h(32)
              .px(10)
              .items_center()
              .rounded(7)
              .border(1)
              .border_color(c.border)
              .bg(c.inputBg)
              .text_color(c.fg)
          )
          .child(
            h_flex()
              .gap(4)
              .items_center()
              .children([1, 2, 3, 4].map(n =>
                chip(`cnt-${n}`, `${n}×`, this.newMemberCount === n, (_e, cx) => {
                  this.newMemberCount = n; cx.notify();
                })
              ))
          )
      )
      .child(div().text_size(11.5).font_medium().text_color(c.dim).child("3. Workspace & Thread Group"))
      .child(
        h_flex()
          .gap(6)
          .flex_wrap()
          .child(chip("ws-worktree", "worktree · Isolated Git Branch + .herdr-swarm/", this.newMemberWorkspace === "worktree", (_e, cx) => {
            this.newMemberWorkspace = "worktree"; cx.notify();
          }))
          .child(chip("ws-inherit", "inherit · Shared Repo", this.newMemberWorkspace === "inherit", (_e, cx) => {
            this.newMemberWorkspace = "inherit"; cx.notify();
          }))
      )
      .child(
        Input.new(this.memberThreadInput)
          .h(32)
          .px(10)
          .items_center()
          .rounded(7)
          .border(1)
          .border_color(c.border)
          .bg(c.inputBg)
          .text_color(c.fg)
      )
      .child(
        Input.new(this.memberModelInput)
          .h(32)
          .px(10)
          .items_center()
          .rounded(7)
          .border(1)
          .border_color(c.border)
          .bg(c.inputBg)
          .text_color(c.fg)
      )
      .child(
        Textarea.new(this.memberBriefInput)
          .h(92)
          .p(10)
          .rounded(7)
          .border(1)
          .border_color(c.border)
          .bg(c.inputBg)
          .text_color(c.fg)
      )
      .child(
        h_flex()
          .pt(4)
          .justify_end()
          .child(
            div()
              .id("btn-spawn-member")
              .px(16)
              .h(34)
              .rounded(8)
              .bg(c.solid)
              .text_color(c.solidFg)
              .text_size(12.5)
              .font_semibold()
              .flex()
              .items_center()
              .cursor_pointer()
              .on_click((_e, cx) => this.submitAddMember(cx))
              .child(this.busy ? "Spawning…" : "Spawn & Post Brief")
          )
      );
  }

  renderDiffDrawer(c) {
    const d = this.diffSnapshot;
    const md = d
      ? `### @${d.name} Workspace Changes\n- **Directory**: \`${d.cwd}\`${d.branch ? `\n- **Branch**: \`${d.branch}\`` : ""}\n\n\`\`\`text\n${d.status || "(working tree clean)"}\n\`\`\`\n\n\`\`\`diff\n${d.diff || "(no uncommitted diff)"}\n\`\`\``
      : "No diff available.";
    return v_flex()
      .id("drawer-diff")
      .flex_1()
      .min_h(0)
      .p(16)
      .gap(10)
      .bg(c.bg)
      .overflow_y_scrollbar()
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(div().font_semibold().text_size(14).text_color(c.fg).child(d ? `Git Diff · @${d.name}` : "Git Diff"))
          .child(
            div()
              .id("close-diff-drawer")
              .text_size(12)
              .text_color(c.muted)
              .cursor_pointer()
              .hover(s => s.text_color(c.fg))
              .on_click((_e, cx) => { this.drawer = null; cx.notify(); })
              .child("Back")
          )
      )
      .child(
        div()
          .text_size(12.8)
          .text_color(c.body)
          .child(TextView.markdown("swarm-diff-view", md).raw_html(false).selectable(true).scrollable(false))
      );
  }

  renderSteerDrawer(c) {
    return v_flex()
      .id("drawer-steer")
      .px(16)
      .py(12)
      .gap(8)
      .flex_none()
      .bg(c.card)
      .border_b(1)
      .border_color(c.border)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(div().text_size(12.5).font_semibold().text_color(c.fg).child(`Direct Message @${this.steerTarget} (off-board)`))
          .child(
            div()
              .id("close-steer")
              .text_size(11.5)
              .text_color(c.muted)
              .cursor_pointer()
              .on_click((_e, cx) => { this.drawer = null; cx.notify(); })
              .child("Cancel")
          )
      )
      .child(
        h_flex()
          .gap(8)
          .child(
            Input.new(this.steerInput)
              .flex_1()
              .h(32)
              .px(10)
              .items_center()
              .rounded(7)
              .border(1)
              .border_color(c.blue)
              .bg(c.inputBg)
              .text_color(c.fg)
          )
          .child(
            div()
              .id("btn-send-steer")
              .px(13)
              .h(32)
              .rounded(7)
              .bg(c.solid)
              .text_color(c.solidFg)
              .text_size(12)
              .font_medium()
              .flex()
              .items_center()
              .cursor_pointer()
              .on_click((_e, cx) => this.submitSteer(cx))
              .child("Send")
          )
      );
  }

  renderSwitchDrawer(c) {
    return v_flex()
      .id("drawer-switch")
      .px(16)
      .py(12)
      .gap(9)
      .flex_none()
      .bg(c.card)
      .border_b(1)
      .border_color(c.border)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(
            v_flex()
              .gap(2)
              .child(div().text_size(12.5).font_semibold().text_color(c.fg).child(`Hot-Swap @${this.switchTarget} Agent Engine`))
              .child(div().text_size(11).text_color(c.dim).child("Snapshots git status/diff into .herdr-swarm/handoffs/ and boots replacement in the same worktree."))
          )
          .child(
            div()
              .id("close-switch")
              .text_size(11.5)
              .text_color(c.muted)
              .cursor_pointer()
              .on_click((_e, cx) => { this.drawer = null; cx.notify(); })
              .child("Cancel")
          )
      )
      .child(
        this.renderAgentGrid(c, this.switchAgent, (key, cx) => {
          this.switchAgent = key;
          cx.notify();
        }, "sw-ag")
      )
      .child(
        h_flex()
          .gap(8)
          .child(
            Input.new(this.switchModelInput)
              .flex_1()
              .h(32)
              .px(10)
              .items_center()
              .rounded(7)
              .border(1)
              .border_color(c.border)
              .bg(c.inputBg)
              .text_color(c.fg)
          )
          .child(
            div()
              .id("btn-confirm-switch")
              .px(14)
              .h(32)
              .rounded(7)
              .bg(c.solid)
              .text_color(c.solidFg)
              .text_size(12)
              .font_semibold()
              .flex()
              .items_center()
              .cursor_pointer()
              .on_click((_e, cx) => this.submitSwitchEngine(cx))
              .child(this.busy ? "Switching…" : "Switch Now")
          )
      );
  }

  renderEmptyState(c) {
    return v_flex()
      .flex_1()
      .min_h(0)
      .p(24)
      .gap(14)
      .items_center()
      .justify_center()
      .bg(c.bg)
      .child(image("mods/swarm/avatar-queen.svg").w(60).h(60).rounded(14))
      .child(div().font_semibold().text_size(15.5).text_color(c.fg).child("No active swarm in this space"))
      .child(
        div()
          .max_w(340)
          .text_center()
          .text_size(12.5)
          .line_height(1.5)
          .text_color(c.muted)
          .child("Orchestrate heterogeneous CLI agents (Claude Code, Codex, Pi, Antigravity, Grok) across isolated Herdr worktrees with Markdown handoffs and a live honeycomb graph.")
      )
      .child(
        div()
          .id("empty-create-swarm")
          .px(18)
          .h(35)
          .rounded(8)
          .bg(c.solid)
          .text_color(c.solidFg)
          .text_size(13)
          .font_semibold()
          .flex()
          .items_center()
          .cursor_pointer()
          .on_click((_e, cx) => this.openNewSwarmDrawer(cx))
          .child("+ New Heterogeneous Swarm")
      )
      .child(
        div()
          .max_w(340)
          .text_center()
          .text_size(11.5)
          .text_color(c.dim)
          .child("Or invoke /herdr-swarm inside any agent terminal.")
      );
  }

  render() {
    const t = theme();
    const c = buildPalette(t);
    const members = this.enrichedMembers();
    const posts = this.filteredPosts();
    const hasSwarm = Boolean(this.detail?.swarm);
    const blockedBanner = hasSwarm ? this.renderBlockedBanner(c, members) : null;
    const fullDrawer = ["new-swarm", "add-member", "diff", "docs"].includes(this.drawer);

    return v_flex()
      .id("swarm-root")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.handleKey(e, cx))
      .on_size_change((sz, cx) => {
        if (sz && Math.abs((sz.width || 0) - this.width) > 10) {
          this.width = sz.width;
          cx.notify();
        }
      })
      .size_full()
      .min_h(0)
      .rounded(10)
      .overflow_hidden()
      .border(1)
      .border_color(c.borderSubtle)
      .bg(c.bg)
      .text_size(13)
      .child(this.renderHeader(c, members))
      .when(hasSwarm, el => el.child(this.renderTabStrip(c, members)))
      .when(Boolean(this.error), el =>
        el.child(
          h_flex()
            .px(16)
            .py(7)
            .bg(c.amberSoft)
            .border_b(1)
            .border_color(c.danger + "55")
            .text_size(12)
            .text_color(c.danger)
            .child(div().flex_1().child(this.error))
            .child(
              div()
                .id("dismiss-err")
                .cursor_pointer()
                .on_click((_e, cx) => { this.error = ""; cx.notify(); })
                .child("✕")
            )
        )
      )
      .when(Boolean(this.notice) && !this.error, el =>
        el.child(
          h_flex()
            .px(16)
            .py(6)
            .bg(c.blueSoft)
            .border_b(1)
            .border_color(c.borderSubtle)
            .text_size(12)
            .text_color(c.fg)
            .child(div().flex_1().truncate().child(this.notice))
            .child(
              div()
                .id("dismiss-notice")
                .text_color(c.dim)
                .cursor_pointer()
                .on_click((_e, cx) => { this.notice = ""; cx.notify(); })
                .child("✕")
            )
        )
      )
      .when(Boolean(blockedBanner), el => el.child(blockedBanner))
      .when(this.drawer === "steer", el => el.child(this.renderSteerDrawer(c)))
      .when(this.drawer === "switch", el => el.child(this.renderSwitchDrawer(c)))
      .when(this.drawer === "diff", el => el.child(this.renderDiffDrawer(c)))
      .when(this.drawer === "docs" && hasSwarm, el => el.child(this.renderDocsDrawer(c)))
      .when(this.drawer === "new-swarm", el => el.child(this.renderNewSwarmDrawer(c)))
      .when(this.drawer === "add-member" && hasSwarm, el => el.child(this.renderAddMemberDrawer(c)))
      .when(!fullDrawer && !hasSwarm, el => el.child(this.renderEmptyState(c)))
      .when(!fullDrawer && hasSwarm && this.tab === "overview", el => el.child(this.renderOverviewPane(c, members)))
      .when(!fullDrawer && hasSwarm && this.tab === "board", el => el.child(this.renderBoardPane(c, members, posts)))
      .when(!fullDrawer && hasSwarm && this.tab === "members", el => el.child(this.renderMembersPane(c, members)))
      .when(!fullDrawer && hasSwarm && this.tab === "graph", el => el.child(this.renderGraphPane(c, members)));
  }
}
