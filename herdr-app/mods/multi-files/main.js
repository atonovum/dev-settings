// A lazy multi-file browser, viewer, and editor for the focused pane's folder.
// Supports multiple open file tabs, vertical/horizontal split view, side-by-side tree,
// read-only / edit mode toggle with safe local & remote saving, and opening files
// as standalone panes beside the terminal.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, ScrollHandle, Scrollbar } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, writeTextFile, watchFolder, theme, settings, window, props, run, checking, notify } from "herdr";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25);
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue;
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const allPanes = panes();
  const pane = f?.pane ? allPanes.find(p => p.pane === f.pane) : null;
  const tabCwd = !pane?.cwd && f?.tab ? allPanes.find(p => p.tab === f.tab && p.cwd)?.cwd : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || tabCwd || space?.folder, on, space: space?.id };
}
const key = () => JSON.stringify(location());
const under = (root, path) => (!root ? path : `${root.endsWith("/") ? root : root + "/"}${path}`);
const baseName = (p) => (p ? p.split(/[\\/]/).pop() : "");
const LANG = {
  ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", cjs: "js",
  toml: "yaml", jsonc: "json", svelte: "html", vue: "html", mdx: "markdown",
};
const PER_FOLDER = 500, TOTAL = 5000, MAX_CACHED_EDITORS = 12, MAX_PREVIEW_CHARS = 400000;

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function utf8ToBase64(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    let cp = str.codePointAt(i);
    if (cp > 0xffff) i++;
    if (cp < 0x80) bytes.push(cp);
    else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63]
      + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=")
      + (i + 2 < bytes.length ? B64[n & 63] : "=");
  }
  return out;
}

async function saveTextSafe(fullPath, nextText, expectedText, on, force = false) {
  if (!on) {
    if (force) {
      const latest = await readTextFile(fullPath);
      await writeTextFile(fullPath, nextText, latest);
    } else {
      await writeTextFile(fullPath, nextText, expectedText);
    }
    return;
  }
  // Remote save over herdr-core: check for external edits first unless force=true.
  if (!force) {
    const latest = await readTextFile(fullPath, { on });
    if (latest !== expectedText) {
      throw new Error("File changed on disk since opened");
    }
  }
  const b64 = utf8ToBase64(nextText);
  const tmpPath = `${fullPath}.herdr-tmp-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const CHUNK = 48000;
  try {
    const initRes = await exec("sh", ["-c", ': > "$1"', "herdr-save", tmpPath], { on });
    if (initRes.code !== 0) throw new Error(initRes.stderr || "Cannot create temp file");
    for (let i = 0; i < b64.length; i += CHUNK) {
      const part = b64.slice(i, i + CHUNK);
      const r = await exec("sh", ["-c", 'printf "%s" "$2" | base64 -d >> "$1"', "herdr-save", tmpPath, part], { on });
      if (r.code !== 0) throw new Error(r.stderr || "Failed writing remote file");
    }
    const mvRes = await exec("sh", ["-c", 'mv "$1" "$2"', "herdr-save", tmpPath, fullPath], { on });
    if (mvRes.code !== 0) throw new Error(mvRes.stderr || "Failed replacing remote file");
  } catch (err) {
    await exec("sh", ["-c", 'rm -f "$1"', "herdr-save", tmpPath], { on }).catch(() => {});
    throw err;
  }
}

function createEditorState(path, text, { readonly = true, softWrap = false, onChange = null, onFocus = null, onBlur = null } = {}) {
  const t = theme();
  const ext = path.includes(".") ? path.split(".").pop().toLowerCase() : "txt";
  const lang = LANG[ext] ?? ext;
  const syntax = (lang === "md" || lang === "markdown")
    ? { heading: t.ansi4, strong: t.foreground, emphasis: t.ansi3, code: t.ansi2, quote: t.dim, list: t.ansi5, link: t.ansi6 }
    : { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 };
  const state = EditorState.new({
    language: lang,
    readonly,
    soft_wrap: softWrap,
    value: text,
    syntax,
  });
  if (onChange) state.on("change", (_e, cx) => onChange(state, cx));
  if (onFocus) state.on("focus", (_e, cx) => onFocus(state, cx));
  if (onBlur) state.on("blur", (_e, cx) => onBlur(state, cx));
  return state;
}

async function directory(path, on) {
  const windowsDirectory = async () => {
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

export default class MultiFiles extends View {
  init(initialProps, cx) {
    const p = initialProps ?? props();
    this.standalone = Boolean(p?.file);
    this.handle = cx.focus_handle();
    this.softWrap = false;
    this.panelWidth = 368;
    this.tabScroll = ScrollHandle.new();

    if (this.standalone) {
      this.file = p.file;
      this.root = p.root ?? "";
      this.on = p.on ?? null;
      this.singleDoc = { state: null, loading: true, error: null, savedText: null, truncated: false, editable: false, focused: false, dirty: false, saving: false, saveError: null, savedFlash: false };
      if (!checking()) this.loadStandalone(cx);
      return;
    }

    this.saved = new Map();
    this.entries = new Map();
    this.folders = new Set();
    this.pending = new Set();
    this.marks = {};

    // Multi-file state
    this.openTabs = [];       // array of relative paths
    this.docs = new Map();    // path -> doc object
    this.activeTab = null;    // primary slot path
    this.secondaryTab = null; // secondary slot path (when split !== "none")
    this.split = "none";      // "none" | "vertical" | "horizontal"
    this.activeSlot = 0;      // 0 = primary, 1 = secondary
    this.showTree = true;     // whether tree is shown

    if (!checking()) {
      this.refresh(cx);
      cx.timer.every(500, cx => this.refreshIfDue(cx));
    }
  }

  async close() {
    this.context?.watch?.pending?.cancel();
    if (this.standalone) {
      this.singleDoc?.state?.release();
      if (this.singleDoc) this.singleDoc.state = null;
      return;
    }
    this.releaseAllDocs();
  }

  // ---------- Shared editor helpers ----------

  rebuildEditor(doc, path, editable, cx) {
    if (!doc?.state) return;
    if (editable && doc.truncated) {
      doc.saveError = "Files over 400 KB are truncated and read-only";
      cx.notify();
      return;
    }
    const currentValue = doc.state.value();
    const sel = (() => { try { return doc.state.selected_range(); } catch { return null; } })();
    try { doc.state.release(); } catch {}
    doc.editable = editable;
    doc.focused = false;
    doc.saveError = null;
    doc.state = createEditorState(path, currentValue, {
      readonly: !editable,
      softWrap: this.softWrap,
      onChange: (state, cx) => {
        if (doc.state !== state) return;
        const wasDirty = doc.dirty;
        doc.dirty = state.value() !== doc.savedText;
        doc.savedFlash = false;
        if (doc.saveError) doc.saveError = null;
        if (wasDirty !== doc.dirty) cx.notify();
      },
      onFocus: (state, cx) => {
        if (doc.state !== state) return;
        if (!doc.focused) { doc.focused = true; cx.notify(); }
      },
      onBlur: (state, cx) => {
        if (doc.state !== state) return;
        if (doc.focused) { doc.focused = false; cx.notify(); }
      },
    });
    if (sel) {
      try { doc.state.set_selected_range(sel); } catch {}
    }
    cx.notify();
    if (editable) {
      const target = doc.state;
      cx.timer.after(30, () => {
        if (doc.state === target && doc.editable) {
          try { target.focus(); } catch {}
        }
      });
    } else {
      try { doc.state.blur(); } catch {}
    }
  }

  revertDoc(doc, path, cx) {
    if (!doc?.state || doc.savedText === null) return;
    try { doc.state.set_value(doc.savedText); } catch {}
    doc.dirty = false;
    doc.saveError = null;
    doc.savedFlash = false;
    cx.notify();
  }

  saveDocObj(doc, path, fullPath, on, cx, force = false) {
    if (!doc?.state || doc.saving || doc.truncated) return;
    if (!doc.dirty && !force) return;
    const nextText = doc.state.value();
    const expectedText = doc.savedText;
    doc.saving = true;
    doc.saveError = null;
    cx.notify();

    cx.spawn(async cx => {
      try {
        await saveTextSafe(fullPath, nextText, expectedText, on, force);
        if (!doc.state) return;
        doc.savedText = nextText;
        doc.dirty = doc.state.value() !== nextText;
        doc.saving = false;
        doc.saveError = null;
        doc.savedFlash = true;
        cx.notify();
        cx.timer.after(1500, cx => {
          doc.savedFlash = false;
          cx.notify();
        });
      } catch (err) {
        doc.saving = false;
        const msg = String(err?.message || err || "Save failed");
        doc.saveError = msg.includes("changed") || msg.includes("stale")
          ? "File changed on disk — reload or force save"
          : msg;
        notify({ title: `Save failed: ${baseName(path)}`, body: doc.saveError, level: "error", timeout: 4000 });
        cx.notify();
      }
    });
  }

  // ---------- Standalone pane mode (opened beside terminal via pane.split) ----------

  loadStandalone(cx) {
    if (!cx || !this.file) return;
    const wasEditable = Boolean(this.singleDoc?.editable);
    this.singleDoc?.state?.release();
    const doc = { state: null, loading: true, error: null, savedText: null, truncated: false, editable: false, focused: false, dirty: false, saving: false, saveError: null, savedFlash: false };
    this.singleDoc = doc;
    const fullPath = this.root ? under(this.root, this.file) : this.file;
    const on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(fullPath, { on });
        if (this.singleDoc !== doc) return;
        if (text === null) {
          doc.loading = false; doc.error = "This file is no longer available";
          return;
        }
        if (text.includes("\0")) {
          doc.loading = false; doc.error = "Binary file · no text preview";
          return;
        }
        const truncated = text.length > MAX_PREVIEW_CHARS;
        const display = truncated ? text.slice(0, MAX_PREVIEW_CHARS) + "\n… (file truncated)" : text;
        doc.savedText = truncated ? null : text;
        doc.truncated = truncated;
        doc.editable = wasEditable && !truncated;
        doc.state = createEditorState(this.file, display, {
          readonly: !doc.editable,
          softWrap: this.softWrap,
          onChange: (state, cx) => {
            if (doc.state !== state) return;
            const wasDirty = doc.dirty;
            doc.dirty = state.value() !== doc.savedText;
            doc.savedFlash = false;
            if (wasDirty !== doc.dirty) cx.notify();
          },
          onFocus: (state, cx) => {
            if (doc.state !== state) return;
            if (!doc.focused) { doc.focused = true; cx.notify(); }
          },
          onBlur: (state, cx) => {
            if (doc.state !== state) return;
            if (doc.focused) { doc.focused = false; cx.notify(); }
          },
        });
        doc.loading = false;
      } catch {
        if (this.singleDoc === doc) {
          doc.loading = false;
          doc.error = "Cannot preview this file (binary, too large, or unreadable)";
        }
      } finally {
        cx.notify();
      }
    });
  }

  renderStandalone(cx) {
    const t = theme();
    const font = this.singleDoc?.state ? settings() : null;
    const doc = this.singleDoc;
    const name = baseName(this.file);
    const fullPath = this.root ? under(this.root, this.file) : this.file;
    const canEdit = Boolean(doc?.state && !doc.truncated);

    return v_flex().id("standalone-file").track_focus(this.handle).size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => {
        if (e.keystroke === "cmd-s" || e.keystroke === "ctrl-s") {
          if (doc?.editable && doc?.dirty) {
            cx.stop_propagation();
            this.saveDocObj(doc, this.file, fullPath, this.on, cx);
          }
        } else if (e.key === "escape" && doc?.editable) {
          try { doc.state?.blur(); } catch {}
        }
      })
      .child(h_flex().h(30).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border)
        .child(svg("mods/multi-files/file.svg").size(13).flex_none().text_color(t.muted))
        .when(Boolean(doc?.dirty), el => el.child(div().size(6).rounded(3).flex_none().bg(t.blocked)))
        .child(div().font_medium().text_size(12.5).flex_none().child(name))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).tooltip(this.file).child(this.file))
        .when(Boolean(doc?.savedFlash), el => el.child(div().text_size(11).flex_none().text_color(t.ansi2).child("Saved")))
        .when(Boolean(doc?.dirty), el => el
          .child(div().id("standalone-revert").h(21).px(6).flex().items_center().rounded(4).cursor_pointer()
            .text_size(11).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("Discard unsaved changes")
            .on_click((_e, cx) => this.revertDoc(doc, this.file, cx)).child("↺"))
          .child(div().id("standalone-save").h(21).px(8).flex().items_center().rounded(4).cursor_pointer()
            .text_size(11).font_medium().bg(t.solid).text_color(t.solid_foreground)
            .tooltip("Save file (⌘S)")
            .on_click((_e, cx) => this.saveDocObj(doc, this.file, fullPath, this.on, cx))
            .child(doc.saving ? "Saving…" : "Save")))
        .when(canEdit, el => el.child(
          div().id("standalone-edit").h(21).px(7).flex().items_center().rounded(4).cursor_pointer()
            .text_size(11)
            .when(doc.editable, el => el.bg(t.accent).text_color(t.accent_foreground).font_medium())
            .when(!doc.editable, el => el.bg(t.raised).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)))
            .tooltip(doc.editable ? "Switch to read-only mode" : "Enable editing")
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); this.rebuildEditor(doc, this.file, !doc.editable, cx); })
            .child(doc.editable ? "Editing" : "Edit")
        ))
        .child(div().id("standalone-wrap").h(21).px(6).flex().items_center().rounded(4).cursor_pointer()
          .text_size(11).when(this.softWrap, el => el.bg(t.selected).text_color(t.foreground)).when(!this.softWrap, el => el.text_color(t.muted))
          .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("Toggle soft wrap")
          .on_click((_e, cx) => {
            this.softWrap = !this.softWrap;
            if (doc?.state && typeof doc.state.set_soft_wrap === "function") {
              try { doc.state.set_soft_wrap(this.softWrap); } catch {}
            }
            cx.notify();
          }).child("Wrap"))
        .child(div().id("standalone-reload").h(21).px(6).flex().items_center().rounded(4).cursor_pointer()
          .text_size(11.5).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("Reload from disk")
          .on_click((_e, cx) => { this.loadStandalone(cx); cx.notify(); }).child("↻")))
      .when(Boolean(doc?.saveError), el => el.child(
        h_flex().h(26).flex_none().px(10).gap(8).items_center().bg(t.ansi1 + "22").border_b(1).border_color(t.border)
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.ansi1).child(doc.saveError))
          .when(doc.saveError.includes("changed on disk"), el => el.child(
            div().id("standalone-force-save").px(6).py(2).rounded(4).cursor_pointer().bg(t.ansi1).text_color("#ffffff").text_size(10.5)
              .on_click((_e, cx) => this.saveDocObj(doc, this.file, fullPath, this.on, cx, true)).child("Overwrite")
          ))
          .child(div().id("standalone-dismiss-err").cursor_pointer().text_color(t.muted).on_click((_e, cx) => { doc.saveError = null; cx.notify(); }).child("×"))
      ))
      .child(
        div().id("standalone-editor-wrap").flex_1().w_full().min_h(0).relative().overflow_hidden()
          .when(Boolean(doc?.editable && doc?.focused), el => el.border_1().border_color(t.accent))
          .on_mouse_down("left", (_e, cx) => {
            if (doc?.editable) {
              cx.stop_propagation();
              if (!doc.focused) { try { doc.state?.focus(); } catch {} }
            }
          })
          .child(
            doc?.state
              ? Editor.new(doc.state).font_family(font.font_family).text_size(font.font_size).size_full()
              : div().p(12).text_color(t.dim).child(doc?.error || "Loading file…")
          )
      );
  }

  // ---------- Document cache & multi-tab management ----------

  releaseDoc(path) {
    const doc = this.docs.get(path);
    if (doc?.state) {
      try { doc.state.release(); } catch {}
    }
    this.docs.delete(path);
  }

  releaseAllDocs() {
    for (const doc of this.docs.values()) {
      if (doc?.state) {
        try { doc.state.release(); } catch {}
      }
    }
    this.docs.clear();
  }

  pruneHiddenDocs() {
    if (this.docs.size <= MAX_CACHED_EDITORS) return;
    const pinned = new Set([this.activeTab, this.secondaryTab].filter(Boolean));
    const removable = [...this.docs.entries()]
      .filter(([p, d]) => !pinned.has(p) && !d.dirty)
      .sort((a, b) => (a[1].touchedAt ?? 0) - (b[1].touchedAt ?? 0));
    while (this.docs.size > MAX_CACHED_EDITORS && removable.length) {
      const [victim] = removable.shift();
      this.releaseDoc(victim);
    }
  }

  ensureLoaded(path, cx, force = false) {
    if (!path || !cx || !this.root) return;
    const existing = this.docs.get(path);
    if (!force && existing && (existing.state || existing.loading)) {
      existing.touchedAt = Date.now();
      return;
    }
    const wasEditable = Boolean(existing?.editable);
    if (existing?.state) {
      try { existing.state.release(); } catch {}
    }
    const token = {
      state: null, loading: true, error: null,
      savedText: null, truncated: false,
      editable: false, focused: false, dirty: false, saving: false, saveError: null, savedFlash: false,
      touchedAt: Date.now(),
    };
    this.docs.set(path, token);
    this.pruneHiddenDocs();

    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(under(root, path), { on });
        if (this.docs.get(path) !== token || !this.current(context)) return;
        if (text === null) {
          token.loading = false;
          token.error = "This file is no longer available";
          return;
        }
        if (text.includes("\0")) {
          token.loading = false;
          token.error = "Binary file · no text preview";
          return;
        }
        const truncated = text.length > MAX_PREVIEW_CHARS;
        const display = truncated ? text.slice(0, MAX_PREVIEW_CHARS) + "\n… (file truncated)" : text;
        token.savedText = truncated ? null : text;
        token.truncated = truncated;
        token.editable = wasEditable && !truncated;
        token.state = createEditorState(path, display, {
          readonly: !token.editable,
          softWrap: this.softWrap,
          onChange: (state, cx) => {
            if (token.state !== state) return;
            const wasDirty = token.dirty;
            token.dirty = state.value() !== token.savedText;
            token.savedFlash = false;
            if (token.saveError) token.saveError = null;
            if (wasDirty !== token.dirty) cx.notify();
          },
          onFocus: (state, cx) => {
            if (token.state !== state) return;
            if (!token.focused) { token.focused = true; cx.notify(); }
          },
          onBlur: (state, cx) => {
            if (token.state !== state) return;
            if (token.focused) { token.focused = false; cx.notify(); }
          },
        });
        token.loading = false;
        token.error = null;
        token.touchedAt = Date.now();
      } catch {
        if (this.docs.get(path) === token && this.current(context)) {
          token.loading = false;
          token.error = "Cannot preview this file (binary, too large, or unreadable)";
        }
      } finally {
        cx.notify();
      }
    });
  }

  openFile(path, cx, { targetSlot = null, forceSplit = false } = {}) {
    if (!path) return;
    if (!this.openTabs.includes(path)) {
      this.openTabs.push(path);
    }
    if (forceSplit && this.split === "none") {
      this.split = this.panelWidth >= 640 ? "horizontal" : "vertical";
    }
    const slot = targetSlot !== null ? targetSlot : (this.split === "none" ? 0 : this.activeSlot);

    if (this.split === "none") {
      this.activeTab = path;
      this.activeSlot = 0;
    } else if (slot === 0) {
      if (this.secondaryTab === path) {
        this.activeSlot = 1;
      } else {
        this.activeTab = path;
        this.activeSlot = 0;
      }
    } else {
      if (this.activeTab === path) {
        this.activeSlot = 0;
      } else {
        this.secondaryTab = path;
        this.activeSlot = 1;
      }
    }

    if (this.panelWidth < 560) this.showTree = false;

    this.ensureLoaded(path, cx);
    const idx = this.openTabs.indexOf(path);
    if (idx >= 0) {
      try { this.tabScroll.scroll_to_item(idx); } catch {}
    }
    cx.notify();
  }

  closeTab(path, cx) {
    const idx = this.openTabs.indexOf(path);
    if (idx < 0) return;
    this.openTabs.splice(idx, 1);
    this.releaseDoc(path);

    if (this.activeTab === path) {
      const fallback = this.openTabs.find(p => p !== this.secondaryTab) ?? this.secondaryTab ?? null;
      if (fallback === this.secondaryTab && this.secondaryTab !== null) {
        this.activeTab = this.secondaryTab;
        this.secondaryTab = null;
        this.activeSlot = 0;
      } else {
        this.activeTab = fallback;
      }
    }
    if (this.secondaryTab === path) {
      this.secondaryTab = this.openTabs.find(p => p !== this.activeTab) ?? null;
      if (!this.secondaryTab) this.activeSlot = 0;
    }

    if (this.openTabs.length === 0) {
      this.activeTab = null;
      this.secondaryTab = null;
      this.split = "none";
      this.activeSlot = 0;
      this.showTree = true;
    } else {
      if (this.activeTab) this.ensureLoaded(this.activeTab, cx);
      if (this.split !== "none" && this.secondaryTab) this.ensureLoaded(this.secondaryTab, cx);
    }
    cx.notify();
  }

  closeAllTabs(cx) {
    this.openTabs = [];
    this.releaseAllDocs();
    this.activeTab = null;
    this.secondaryTab = null;
    this.split = "none";
    this.activeSlot = 0;
    this.showTree = true;
    cx.notify();
  }

  setSplit(mode, cx) {
    if (this.split === mode) {
      this.split = "none";
      this.activeSlot = 0;
      cx.notify();
      return;
    }
    this.split = mode;
    if (mode !== "none") {
      if (!this.secondaryTab || this.secondaryTab === this.activeTab) {
        this.secondaryTab = this.openTabs.find(p => p !== this.activeTab) ?? null;
      }
      if (this.secondaryTab) {
        this.ensureLoaded(this.secondaryTab, cx);
      } else {
        this.activeSlot = 1;
      }
    }
    cx.notify();
  }

  swapSplit(cx) {
    if (this.split === "none" || !this.secondaryTab) return;
    const prev = this.activeTab;
    this.activeTab = this.secondaryTab;
    this.secondaryTab = prev;
    this.activeSlot = this.activeSlot === 0 ? 1 : 0;
    cx.notify();
  }

  toggleWrap(cx) {
    this.softWrap = !this.softWrap;
    for (const doc of this.docs.values()) {
      if (doc?.state && typeof doc.state.set_soft_wrap === "function") {
        try { doc.state.set_soft_wrap(this.softWrap); } catch {}
      }
    }
    cx.notify();
  }

  openInMainPane(path) {
    if (!path || !this.root) return;
    run("pane.split", {
      direction: "right",
      mod: "multi-files",
      props: { file: path, root: this.root, on: this.on },
    });
  }

  // ---------- Folder watching & Git status (preserved from shipped files mod) ----------

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? under(root, path) : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    if (checking()) return;
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, {
          folders: new Set(this.folders),
          openTabs: [...this.openTabs],
          activeTab: this.activeTab,
          secondaryTab: this.secondaryTab,
          split: this.split,
          showTree: this.showTree,
        });
        this.context.watch?.pending?.cancel();
      }
      this.releaseAllDocs();
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 };
      this.root = cwd;
      this.on = on;
      this.entries = new Map();
      this.folders = new Set(saved?.folders);
      this.pending = new Set();
      this.marks = {};
      this.error = null;
      this.limited = false;
      this.loading = false;

      this.openTabs = saved?.openTabs ? [...saved.openTabs] : [];
      this.activeTab = saved?.activeTab ?? this.openTabs[0] ?? null;
      this.secondaryTab = saved?.secondaryTab ?? null;
      this.split = saved?.split ?? "none";
      this.activeSlot = 0;
      this.showTree = saved ? saved.showTree : true;
      if (this.openTabs.length === 0) this.showTree = true;

      if (this.activeTab) this.ensureLoaded(this.activeTab, cx);
      if (this.split !== "none" && this.secondaryTab) this.ensureLoaded(this.secondaryTab, cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        let covered = dirtyAtListing;
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[under(root, entry.slice(3))] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.marks = marks;
        this.error = null;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  // ---------- Rendering helpers ----------

  markColor(mark, t) {
    return mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked;
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    const openSet = new Set(this.openTabs);
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      const open = this.folders.has(path);
      const mark = this.marks[under(this.root, path)];
      const isTab = !entry.dir && openSet.has(path);
      const isDirty = isTab && Boolean(this.docs.get(path)?.dirty);
      const isShown = !entry.dir && (path === this.activeTab || (this.split !== "none" && path === this.secondaryTab));

      out.push(
        h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 16).pr(6).gap(6).items_center().rounded(6).cursor_pointer()
          .when(isShown, el => el.bg(t.selected))
          .hover(s => s.bg(t.hover))
          .on_click((e, cx) => {
            if (entry.dir) this.toggle(path, cx);
            else if (e?.modifiers?.shift) this.openFile(path, cx, { targetSlot: 1, forceSplit: true });
            else this.openFile(path, cx);
          })
          .on_mouse_down("right", (_e, cx) => {
            if (entry.dir) return;
            cx.stop_propagation();
            this.openFile(path, cx, { targetSlot: 1, forceSplit: true });
          })
          .child(entry.dir
            ? svg(`mods/multi-files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim)
            : div().w(12).flex_none().flex().items_center().justify_center()
                .when(isTab, el => el.child(div().size(5).rounded(3).bg(isDirty ? t.blocked : isShown ? t.accent : t.muted))))
          .child(svg(`mods/multi-files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(isShown ? t.foreground : t.muted))
          .child(div().flex_1().min_w(0).truncate().when(isShown, el => el.font_medium()).child(entry.name))
          .when(Boolean(mark), el => el.child(div().text_size(11).flex_none().text_color(this.markColor(mark, t)).child(mark)))
          .when(!entry.dir, el => el.child(
            div().id(`file-pane-${path}`).size(20).flex_none().flex().items_center().justify_center().rounded(4)
              .text_color(t.dim).hover(s => s.bg(t.raised).text_color(t.foreground))
              .tooltip("Open beside terminal (Shift/Right-click row to split in panel)")
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => { cx.stop_propagation(); this.openInMainPane(path); })
              .child(svg("mods/pane/split-right.svg").size(11))
          ))
      );
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  renderTabBar(t) {
    return h_flex().id("file-tab-bar").h(30).flex_none().px(6).gap(4).items_center()
      .border_b(1).border_color(t.border).bg(t.chrome)
      .child(
        h_flex().id("file-tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3)
          .overflow_x_scroll().track_scroll(this.tabScroll)
          .children(this.openTabs.map(path => {
            const name = baseName(path);
            const doc = this.docs.get(path);
            const isDirty = Boolean(doc?.dirty);
            const inPrimary = path === this.activeTab;
            const inSecondary = this.split !== "none" && path === this.secondaryTab;
            const isActive = (this.split === "none" && inPrimary)
              || (this.split !== "none" && ((this.activeSlot === 0 && inPrimary) || (this.activeSlot === 1 && inSecondary)));
            const isVisible = inPrimary || inSecondary;
            const mark = this.marks[under(this.root, path)];

            return h_flex().id(`ftab-${path}`).h(23).px(7).gap(5).flex_none().items_center().rounded(5).cursor_pointer()
              .text_size(11.5).tooltip(isDirty ? `${path} (unsaved changes)` : path)
              .when(isActive, el => el.bg(t.background).text_color(t.foreground).font_medium().border(1).border_color(t.border))
              .when(!isActive && isVisible, el => el.bg(t.selected).text_color(t.foreground))
              .when(!isVisible, el => el.text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)))
              .on_click((e, cx) => {
                if (e?.modifiers?.shift) this.openFile(path, cx, { targetSlot: 1, forceSplit: true });
                else this.openFile(path, cx);
              })
              .on_mouse_down("middle", (_e, cx) => {
                cx.stop_propagation();
                this.closeTab(path, cx);
              })
              .on_mouse_down("right", (_e, cx) => {
                cx.stop_propagation();
                this.openFile(path, cx, { targetSlot: 1, forceSplit: true });
              })
              .when(this.split !== "none" && (inPrimary || inSecondary), el => el.child(
                div().text_size(9.5).px(3).rounded(3).flex_none()
                  .bg(isActive ? t.accent : t.raised)
                  .text_color(isActive ? t.accent_foreground : t.dim)
                  .child(inPrimary ? "1" : "2")
              ))
              .when(isDirty, el => el.child(div().size(6).rounded(3).flex_none().bg(t.blocked)))
              .child(div().max_w(130).truncate().when(Boolean(mark), el => el.text_color(this.markColor(mark, t))).child(name))
              .child(
                div().id(`ftab-close-${path}`).size(15).flex_none().flex().items_center().justify_center().rounded(3)
                  .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
                  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                  .on_click((_e, cx) => { cx.stop_propagation(); this.closeTab(path, cx); })
                  .child(svg("mods/pane/close.svg").size(9))
              );
          }))
      );
  }

  renderEditorSlot(slotIndex, path, t, font) {
    const isSplit = this.split !== "none";
    const isFocused = isSplit && this.activeSlot === slotIndex;
    const doc = path ? this.docs.get(path) : null;
    const hasState = Boolean(doc?.state);
    const canEdit = Boolean(hasState && !doc.truncated);
    const fullPath = path && this.root ? under(this.root, path) : path;

    return v_flex().id(`file-slot-${slotIndex}`).flex_1().min_h(0).min_w(0).overflow_hidden()
      .when(this.split === "horizontal", el => el.h_full())
      .when(this.split !== "horizontal", el => el.w_full())
      .on_mouse_down("left", (_e, cx) => {
        if (isSplit && this.activeSlot !== slotIndex) {
          this.activeSlot = slotIndex;
          cx.notify();
        }
      })
      .on_key_down((e, cx) => {
        if (e.keystroke === "cmd-s" || e.keystroke === "ctrl-s") {
          if (doc?.editable && doc?.dirty && fullPath) {
            cx.stop_propagation();
            this.saveDocObj(doc, path, fullPath, this.on, cx);
          }
        } else if (e.key === "escape" && doc?.editable) {
          try { doc.state?.blur(); } catch {}
        }
      })
      .child(
        h_flex().h(28).flex_none().px(8).gap(5).items_center().border_b(1)
          .border_color(isFocused ? t.accent : t.border)
          .when(isFocused, el => el.bg(t.surface))
          .when(isSplit, el => el.child(
            div().text_size(10).px(4).py(1).rounded(3).flex_none()
              .bg(isFocused ? t.accent : t.raised)
              .text_color(isFocused ? t.accent_foreground : t.dim)
              .child(slotIndex === 0 ? "1" : "2")
          ))
          .when(Boolean(doc?.dirty), el => el.child(div().size(6).rounded(3).flex_none().bg(t.blocked)))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5)
            .text_color(path ? (isFocused ? t.foreground : t.muted) : t.dim)
            .tooltip(path ?? "")
            .child(path ?? "Select a file from tree or tab bar"))
          .when(Boolean(doc?.savedFlash), el => el.child(
            div().text_size(10.5).flex_none().text_color(t.ansi2).child("Saved")
          ))
          .when(Boolean(path && doc?.dirty), el => el
            .child(div().id(`slot-revert-${slotIndex}`).size(20).flex().items_center().justify_center().rounded(4).cursor_pointer()
              .text_size(11).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("Discard unsaved changes")
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => { cx.stop_propagation(); this.revertDoc(doc, path, cx); })
              .child("↺"))
            .child(div().id(`slot-save-${slotIndex}`).h(20).px(7).flex().items_center().rounded(4).cursor_pointer()
              .text_size(10.5).font_medium().bg(t.solid).text_color(t.solid_foreground).tooltip("Save file (⌘S)")
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => { cx.stop_propagation(); this.saveDocObj(doc, path, fullPath, this.on, cx); })
              .child(doc.saving ? "Saving…" : "Save")))
          .when(canEdit, el => el.child(
            div().id(`slot-edit-${slotIndex}`).h(20).px(6).flex().items_center().rounded(4).cursor_pointer()
              .text_size(10.5)
              .when(doc.editable, el => el.bg(t.accent).text_color(t.accent_foreground).font_medium())
              .when(!doc.editable, el => el.bg(t.raised).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)))
              .tooltip(doc.editable ? "Switch to read-only mode" : "Enable editing")
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => { cx.stop_propagation(); this.rebuildEditor(doc, path, !doc.editable, cx); })
              .child(doc.editable ? "Editing" : "Edit")
          ))
          .when(Boolean(path), el => el
            .child(div().id(`slot-wrap-${slotIndex}`).h(20).px(5).flex().items_center().rounded(4).cursor_pointer()
              .text_size(10.5).when(this.softWrap, el => el.bg(t.selected).text_color(t.foreground)).when(!this.softWrap, el => el.text_color(t.dim))
              .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("Toggle soft wrap")
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => { cx.stop_propagation(); this.toggleWrap(cx); })
              .child("Wrap"))
            .child(div().id(`slot-reload-${slotIndex}`).size(20).flex().items_center().justify_center().rounded(4).cursor_pointer()
              .text_size(11.5).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("Reload from disk")
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => { cx.stop_propagation(); this.ensureLoaded(path, cx, true); cx.notify(); })
              .child("↻"))
            .child(div().id(`slot-pane-${slotIndex}`).size(20).flex().items_center().justify_center().rounded(4).cursor_pointer()
              .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("Open as pane beside terminal")
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => { cx.stop_propagation(); this.openInMainPane(path); })
              .child(svg("mods/pane/split-right.svg").size(11))))
          .when(isSplit && slotIndex === 1, el => el
            .when(Boolean(this.secondaryTab), el => el.child(
              div().id("slot-swap").size(20).flex().items_center().justify_center().rounded(4).cursor_pointer()
                .text_size(11).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("Swap split files")
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click((_e, cx) => { cx.stop_propagation(); this.swapSplit(cx); })
                .child("⇄")
            ))
            .child(div().id("slot-close-split").size(20).flex().items_center().justify_center().rounded(4).cursor_pointer()
              .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("Close split view")
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => { cx.stop_propagation(); this.setSplit("none", cx); })
              .child(svg("mods/pane/close.svg").size(10))))
      )
      .when(Boolean(doc?.saveError), el => el.child(
        h_flex().h(26).flex_none().px(8).gap(6).items_center().bg(t.ansi1 + "22").border_b(1).border_color(t.border)
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.ansi1).tooltip(doc.saveError).child(doc.saveError))
          .when(doc.saveError.includes("changed on disk"), el => el.child(
            div().id(`slot-force-save-${slotIndex}`).px(6).py(2).rounded(4).cursor_pointer().bg(t.ansi1).text_color("#ffffff").text_size(10.5)
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => { cx.stop_propagation(); this.saveDocObj(doc, path, fullPath, this.on, cx, true); })
              .child("Overwrite")
          ))
          .child(div().id(`slot-dismiss-err-${slotIndex}`).cursor_pointer().text_color(t.muted)
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); doc.saveError = null; cx.notify(); }).child("×"))
      ))
      .when(!path, el => el.child(
        v_flex().flex_1().items_center().justify_center().gap(8).p(16)
          .child(div().text_size(12).text_color(t.dim).child("Pick another file to compare side-by-side"))
          .child(div().id("slot-open-tree").px(10).py(5).rounded(6).cursor_pointer()
            .bg(t.raised).text_size(12).text_color(t.foreground).hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { this.activeSlot = slotIndex; this.showTree = true; cx.notify(); })
            .child("Browse files"))
      ))
      .when(Boolean(path), el => el.child(
        div().id(`slot-editor-wrap-${slotIndex}`).flex_1().w_full().min_h(0).relative().overflow_hidden()
          .when(Boolean(doc?.editable && doc?.focused), el => el.border_1().border_color(t.accent))
          .on_mouse_down("left", (_e, cx) => {
            if (isSplit && this.activeSlot !== slotIndex) {
              this.activeSlot = slotIndex;
              cx.notify();
            }
            if (doc?.editable) {
              cx.stop_propagation();
              if (!doc.focused) { try { doc.state?.focus(); } catch {} }
            }
          })
          .child(
            hasState
              ? Editor.new(doc.state).font_family(font.font_family).text_size(font.font_size).size_full()
              : div().p(12).text_color(t.dim).child(doc?.error || "Loading file…")
          )
      ));
  }

  renderTree(t, sideBySide) {
    return div().id("files-tree-wrap")
      .when(sideBySide, el => el.w(210).flex_none().border_r(1).border_color(t.border))
      .when(!sideBySide, el => el.flex_1().min_w(0))
      .h_full().min_h(0).relative().overflow_hidden()
      .child(
        v_flex().id("files-tree").absolute().inset_0().overflow_y_scroll().p(6)
          .children(this.rows("", 0, [], t))
          .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(
            div().p(8).text_size(12).text_color(t.dim)
              .child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))
          ))
          .when(this.limited, el => el.child(
            div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")
          ))
      )
      .child(Scrollbar.vertical("files-tree").absolute().inset_0());
  }

  render(cx) {
    if (this.standalone) return this.renderStandalone(cx);

    if (!checking()) {
      if (key() !== this.context?.key) this.refresh(cx);
      else this.refreshIfDue(cx);
    }

    const t = theme();
    const s = settings();
    const bare = props()?.bare === true;
    const hasTabs = this.openTabs.length > 0;
    const wide = this.panelWidth >= 560;
    const showTreePane = !hasTabs || this.showTree;
    const showEditors = hasTabs && (!this.showTree || wide);
    const activeTarget = this.split !== "none" && this.activeSlot === 1 && this.secondaryTab
      ? this.secondaryTab
      : this.activeTab;

    const iconBtn = (id, icon, label, active, onClick) =>
      div().id(id).size(22).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer()
        .when(active, el => el.bg(t.selected).text_color(t.foreground))
        .when(!active, el => el.text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)))
        .accessibility_label(label).tooltip(label)
        .on_click(onClick)
        .child(svg(icon).size(12));

    return v_flex().id("files").track_focus(this.handle).size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .on_size_change((size, cx) => {
        const w = size.width / (settings()?.zoom || 1);
        if (Math.abs(w - this.panelWidth) > 8) {
          this.panelWidth = w;
          cx.notify();
        }
      })
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      // Header
      .child(
        h_flex().h(bare ? 32 : 42).flex_none().px(10).gap(6).items_center()
          .when(bare, el => el.text_size(12.5))
          .border_b(1).border_color(t.border)
          .when(hasTabs, el => el.child(
            iconBtn("files-tree-toggle", "mods/workspace-chrome/panel-left.svg",
              this.showTree ? "Hide file tree" : "Show file tree", this.showTree,
              (_e, cx) => { this.showTree = !this.showTree; cx.notify(); })
          ))
          .child((bare ? div().font_medium() : div().font_semibold()).flex_none().child("Files"))
          .when(hasTabs, el => el.child(
            div().text_size(11).px(5).py(1).rounded(8).flex_none().bg(t.raised).text_color(t.muted)
              .child(String(this.openTabs.length))
          ))
          .child(div().flex_1().min_w(0).truncate().text_right().text_size(11.5).text_color(t.dim)
            .child(this.root?.split(/[\\/]/).pop() ?? ""))
          .when(hasTabs, el => el
            .child(iconBtn("files-split-down", "mods/pane/split-down.svg",
              this.split === "vertical" ? "Close top/bottom split" : "Split top / bottom",
              this.split === "vertical",
              (_e, cx) => this.setSplit("vertical", cx)))
            .child(iconBtn("files-split-right", "mods/pane/split-right.svg",
              this.split === "horizontal" ? "Close side-by-side split" : "Split left / right",
              this.split === "horizontal",
              (_e, cx) => this.setSplit("horizontal", cx)))
            .when(Boolean(activeTarget), el => el.child(
              iconBtn("files-open-pane", "mods/workspace-chrome/layers.svg",
                "Open active file as pane beside terminal", false,
                () => this.openInMainPane(activeTarget))
            ))
            .child(iconBtn("files-close-all", "mods/pane/close.svg",
              "Close all file tabs", false,
              (_e, cx) => this.closeAllTabs(cx))))
      )
      // Tab strip (always visible while any file is open)
      .when(hasTabs, el => el.child(this.renderTabBar(t)))
      // Body: Tree (optional side-by-side when wide, or full view when narrow) + 1 or 2 Editor slots
      .child(
        div().id("files-body").flex().flex_row().items_stretch().flex_1().w_full().min_h(0).min_w(0).overflow_hidden()
          .when(showTreePane, el => el.child(this.renderTree(t, showEditors)))
          .when(showEditors, el => el.child(
            div().id("files-editors-wrap").flex_1().h_full().min_h(0).min_w(0).relative().overflow_hidden()
              .child(
                this.split === "horizontal"
                  ? div().id("files-split-h").flex().flex_row().items_stretch().absolute().inset_0().overflow_hidden()
                      .child(this.renderEditorSlot(0, this.activeTab, t, s))
                      .child(div().w(1).h_full().flex_none().bg(t.border))
                      .child(this.renderEditorSlot(1, this.secondaryTab, t, s))
                  : this.split === "vertical"
                    ? v_flex().id("files-split-v").absolute().inset_0().overflow_hidden()
                        .child(this.renderEditorSlot(0, this.activeTab, t, s))
                        .child(div().h(1).w_full().flex_none().bg(t.border))
                        .child(this.renderEditorSlot(1, this.secondaryTab, t, s))
                    : v_flex().id("files-single").absolute().inset_0().overflow_hidden()
                        .child(this.renderEditorSlot(0, this.activeTab, t, s))
              )
          ))
      );
  }
}
