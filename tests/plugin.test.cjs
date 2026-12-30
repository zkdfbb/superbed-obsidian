"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");
const { TextEncoder } = require("node:util");

const MANIFEST = JSON.parse(fs.readFileSync(path.join(__dirname, "../manifest.json"), "utf8"));
const SOURCE = fs.readFileSync(path.join(__dirname, "../main.js"), "utf8");
const ID = "12345678-1234-1234-1234-123456789abc";
const URL_VALUE = "https://Pic1.imgdd.cc/i/sample.jpg?format=original%2f";

class Element {
  constructor(type, options = {}) {
    this.type = type;
    this.options = options;
    this.children = [];
    this.events = {};
    this.value = "";
    this.files = [];
    this.text = options.text || "";
  }
  createEl(type, options) {
    const el = new Element(type, options);
    this.children.push(el);
    return el;
  }
  empty() { this.children = []; }
  setText(text) { this.text = text; }
  setAttribute(key, value) { this.options[key] = value; }
  addClass(name) { this.options.cls = name; }
  addEventListener(key, listener) { this.events[key] = listener; }
  focus() {}
  select() { this.selected = true; }
}
class BaseButton {
  setButtonText(text) { this.text = text; return this; }
  setCta() { return this; }
  onClick(fn) { this.click = fn; return this; }
  setDisabled(disabled) { this.disabled = disabled; return this; }
}
class Setting {
  constructor(el) { this.el = el; this.controls = []; }
  setName(name) { this.name = name; return this; }
  setDesc(desc) { this.desc = desc; return this; }
  addButton(fn) { const b = new BaseButton(); this.controls.push(b); fn(b); return this; }
  addDropdown(fn) {
    const d = { addOption() { return this; }, setValue() { return this; },
      onChange(cb) { this.change = cb; return this; } };
    fn(d); return this;
  }
  addToggle(fn) {
    const d = { setValue() { return this; }, onChange(cb) { this.change = cb; return this; } };
    fn(d); return this;
  }
  addComponent(fn) { fn(this.el); return this; }
}
class SecretComponent {
  constructor(app, el) { this.el = el; }
  setValue(value) { this.value = value; return this; }
  onChange(fn) { this.change = fn; return this; }
}
class MarkdownView {}
class Editor {
  constructor(text = "initial") {
    this.value = text;
    this.cursor = { line: 0, ch: text.length };
    this.selection = "";
    this.insertions = [];
  }
  getValue() { return this.value; }
  getCursor() { return this.cursor; }
  getSelection() { return this.selection; }
  replaceRange(text, from, to) {
    assert.equal(from.line, to.line);
    assert.equal(from.ch, to.ch);
    this.value = this.value.slice(0, from.ch) + text + this.value.slice(to.ch);
    this.insertions.push(text);
  }
}

function mockFile(name = "sample.jpg", mime = "image/jpeg", bytes = [0xff, 0xd8, 0xff, 0xd9]) {
  return {
    name, type: mime, size: bytes.length,
    async arrayBuffer() { return Uint8Array.from(bytes).buffer; }
  };
}

function success(url = URL_VALUE) {
  return { status: 200, json: {
    success: true, total: 1, succeed: 1, failed: 0,
    files: [{ id: ID, url }]
  } };
}

async function setup({ data, responses, secret, editor } = {}) {
  const commands = [];
  const notices = [];
  const modals = [];
  const calls = [];
  const saved = [];
  const paste = {};
  const secrets = {
    "key-cc": secret === undefined ? "test-placeholder-cc" : secret,
    "key-intl": "test-placeholder-intl",
    "key-cn": "test-placeholder-cn"
  };
  const noteEditor = editor || new Editor();
  const file = { path: "test.md" };
  const active = new MarkdownView();
  active.file = file;
  active.editor = noteEditor;
  const app = {
    secretStorage: { getSecret(name) { return secrets[name] ?? null; } },
    workspace: {
      active,
      on(event, cb) { paste[event] = cb; return { cb }; },
      getActiveViewOfType() { return this.active; }
    }
  };
  class Plugin {
    constructor(app) { this.app = app; }
    async loadData() { return data ?? { ccApiSecret: "key-cc" }; }
    async saveData(options) { saved.push(JSON.parse(JSON.stringify(options))); }
    addSettingTab(tab) { this.tab = tab; }
    addCommand(command) { commands.push(command); }
    registerEvent() {}
  }
  class PluginSettingTab {
    constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = new Element("div"); }
  }
  class Modal {
    constructor(app) { this.app = app; this.contentEl = new Element("div"); modals.push(this); }
    open() { this.opened = true; this.onOpen(); }
    close() { if (!this.opened) return; this.opened = false; this.onClose(); }
  }
  class Notice { constructor(text) { notices.push(text); } }
  const pending = (responses || []).slice();
  const fetch = async (url, options) => {
    const arg = { ...options, url };
    calls.push(arg);
    const next = pending.shift();
    if (next instanceof Error) throw next;
    const result = typeof next === "function" ? await next(arg) : next || success();
    return {
      status: result.status, url: result.url ?? url,
      redirected: result.redirected === true,
      async json() { return result.json; }
    };
  };
  const host = { Plugin, PluginSettingTab, Setting, SecretComponent, Modal, Notice, MarkdownView };
  const context = {
    require(module) { assert.equal(module, "obsidian"); return host; },
    module: { exports: {} },
    crypto: webcrypto, URL, TextEncoder, Uint8Array, fetch, navigator: { clipboard: { writeText: async () => {} } }
  };
  vm.runInNewContext(SOURCE, context, { filename: "main.js" });
  const plugin = new context.module.exports(app);
  await plugin.onload();
  const show = () => {
    commands[0].editorCallback(noteEditor, { file });
    return plugin.uploadModal;
  };
  const openWith = files => {
    const modal = show();
    modal.input.files = files;
    modal.input.events.change();
    return modal;
  };
  const emitPaste = (files, text = "", html = "") => {
    const evt = {
      clipboardData: {
        files, getData(kind) { return kind === "text/plain" ? text : html; }
      },
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }
    };
    paste["editor-paste"](evt, noteEditor, { file });
    return evt;
  };
  return { plugin, editor: noteEditor, file, app, calls, notices, modals, saved, commands, show, openWith, emitPaste };
}

test("build and manifest are consistent with the native release contract", () => {
  assert.equal(SOURCE, fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8"));
  assert.equal(MANIFEST.id, "superbed-image-uploader");
  assert.equal(MANIFEST.minAppVersion, "1.11.4");
  assert.equal(MANIFEST.isDesktopOnly, false);
  assert.ok(MANIFEST.description.endsWith("."));
  assert.ok(MANIFEST.description.length <= 250);
  assert.match(MANIFEST.version, /^\d+\.\d+\.\d+$/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname, "../versions.json")))[MANIFEST.version], MANIFEST.minAppVersion);
});

test("command → file picker → confirmation sends one correct multipart file and inserts its URL", async () => {
  const h = await setup();
  assert.equal(h.commands[0].id, "upload-images");
  const modal = h.openWith([mockFile()]);
  assert.equal(h.calls.length, 0);
  assert.equal(modal.uploadButton.disabled, false);
  await modal.start();
  assert.equal(h.calls.length, 1);
  const call = h.calls[0];
  assert.equal(call.url, "https://api.superbed.cc/api/v1/upload/");
  assert.equal(call.method, "POST");
  assert.equal(call.headers["X-API-Key"], "test-placeholder-cc");
  assert.equal(call.redirect, "error");
  assert.equal(call.credentials, "omit");
  assert.equal(call.mode, "cors");
  assert.equal(call.referrerPolicy, "no-referrer");
  const fetchRequest = new Request(call.url, call);
  assert.equal(fetchRequest.redirect, "error");
  assert.equal(fetchRequest.credentials, "omit");
  const request = new Request("https://example.test/", {
    method: "POST", headers: { "Content-Type": call.headers["Content-Type"] }, body: call.body
  });
  const form = await request.formData();
  const file = form.get("files");
  assert.equal(file.type, "image/jpeg");
  assert.equal(file.name, "sample.jpg");
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [0xff, 0xd8, 0xff, 0xd9]);
  assert.deepEqual(h.editor.insertions, ["![image](<" + URL_VALUE + ">)"]);
});

test("legacy region and key names are ignored; new .cc secret selection is required", async () => {
  const h = await setup({ data: {
    region: "china", internationalSecret: "key-intl", chinaSecret: "key-cn",
    apiKey: "not-persisted"
  } });
  await h.plugin.saveSettings();
  assert.deepEqual(h.saved[0], { ccApiSecret: "", promptOnPaste: false });
  assert.equal(h.show(), null);
  assert.equal(h.calls.length, 0);
  h.plugin.settings.ccApiSecret = "key-cc";
  await h.plugin.saveSettings();
  assert.deepEqual(h.saved[1], { ccApiSecret: "key-cc", promptOnPaste: false });
  await h.openWith([mockFile()]).start();
  assert.equal(h.calls[0].headers["X-API-Key"], "test-placeholder-cc");
  assert.equal(h.calls[0].url, "https://api.superbed.cc/api/v1/upload/");
});

test("unconfigured key blocks command and never reads files or sends requests", async () => {
  const h = await setup({ secret: "" });
  assert.equal(h.show(), null);
  assert.equal(h.calls.length, 0);
  assert.match(h.notices[0], /Configure a Superbed .cc API key/);
});

test("paste is disabled by default, opt-in only prompts and mixed content remains native", async () => {
  const h = await setup();
  assert.equal(h.emitPaste([mockFile()]).defaultPrevented, false);
  h.plugin.settings.promptOnPaste = true;
  assert.equal(h.emitPaste([mockFile()], "ordinary text").defaultPrevented, false);
  assert.equal(h.emitPaste([mockFile()], "", "<p>mixed</p>").defaultPrevented, false);
  assert.equal(h.emitPaste([mockFile("x.html", "text/html")]).defaultPrevented, false);
  const evt = h.emitPaste([mockFile()]);
  assert.equal(evt.defaultPrevented, true);
  assert.ok(h.plugin.uploadModal);
  assert.equal(h.calls.length, 0);
  h.plugin.uploadModal.close();
  assert.equal(h.editor.value, "initial");
  assert.equal(h.calls.length, 0);
});

test("batch preserves order and stops on first failure; successful partial results remain available", async () => {
  const h = await setup({ responses: [
    success("https://pic.example.test/i/first.jpg"),
    { status: 429, json: {} }
  ] });
  await h.openWith([mockFile("first.jpg"), mockFile("second.jpg"), mockFile("third.jpg")]).start();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.editor.insertions, ["![image](<https://pic.example.test/i/first.jpg>)"]);
  assert.equal(h.plugin.resultModal.uncompleted, 2);
  assert.match(h.plugin.resultModal.errors[0], /Upload limit reached/);
});

test("unsafe server response, malformed data and authentication errors cannot mutate the note", async () => {
  const examples = [
    success("http://pic.example.test/i/file.jpg"),
    success("https://user:pass@pic.example.test/i/file.jpg"),
    success("https://example.test/i/evil>file.jpg"),
    { status: 200, get json() { throw Error("bad json"); } },
    { status: 200, json: { success: true, total: 1, succeed: 1, failed: 1, files: [{ id: ID, url: URL_VALUE }] } },
    { status: 200, json: { success: true, total: 1, succeed: 1, failed: 0, files: [{ id: "", url: URL_VALUE }] } },
    { status: 401, json: {} },
    { status: 302, json: {} },
    { ...success(), redirected: true },
    { ...success(), url: "https://untrusted.example.test/" },
    new Error("must not expose test-placeholder-secret")
  ];
  for (const response of examples) {
    const h = await setup({ responses: [response] });
    await h.openWith([mockFile()]).start();
    assert.equal(h.editor.value, "initial");
    assert.equal(h.calls.length, 1);
    assert.ok(h.notices.length);
    assert.equal(h.notices.some(n => n.includes("test-placeholder-secret")), false);
  }
});

test("editor changes in flight cause a recoverable result rather than a stale insertion", async () => {
  const h = await setup({ responses: [() => {
    h.editor.value = "changed by user";
    return success();
  }] });
  await h.openWith([mockFile()]).start();
  assert.equal(h.editor.value, "changed by user");
  assert.deepEqual(h.editor.insertions, []);
  assert.equal(h.plugin.resultModal.links, "![image](<" + URL_VALUE + ">)");
});

test("closing while an upload is in flight prevents another request and preserves confirmed links", async () => {
  let release;
  let entered;
  const requestEntered = new Promise(resolve => { entered = resolve; });
  const h = await setup({ responses: [() => {
    entered();
    return new Promise(resolve => { release = resolve; });
  }] });
  const modal = h.openWith([mockFile("1.jpg"), mockFile("2.jpg")]);
  const uploading = modal.start();
  await requestEntered;
  modal.close();
  release(success());
  await uploading;
  assert.equal(h.calls.length, 1);
  assert.equal(h.editor.value, "initial");
  assert.equal(h.plugin.resultModal.links, "![image](<" + URL_VALUE + ">)");
});

test("invalid file count, MIME and sizes do not send HTTP requests", async () => {
  for (const files of [
    [],
    Array.from({ length: 11 }, () => mockFile()),
    [mockFile("evil.svg", "image/svg+xml")],
    [mockFile("empty.jpg", "image/jpeg", [])],
    [{ name: "large.jpg", size: 20 * 1024 * 1024 + 1, type: "image/jpeg" }]
  ]) {
    const h = await setup();
    const modal = h.openWith(files);
    assert.equal(modal.uploadButton.disabled, true);
    await modal.start();
    assert.equal(h.calls.length, 0);
  }
});

test("multipart filenames strip paths and control characters", async () => {
  const h = await setup();
  await h.openWith([mockFile("private/path/evil\"\r\n.jpg")]).start();
  const call = h.calls[0];
  const request = new Request("https://example.test/", {
    method: "POST", headers: { "Content-Type": call.headers["Content-Type"] }, body: call.body
  });
  const form = await request.formData();
  assert.equal(form.get("files").name, "evil___.jpg");
  assert.equal([...form.keys()].length, 1);
});

test("settings tab loads using native SecretComponent and unload prevents writes", async () => {
  const h = await setup();
  h.plugin.tab.display();
  const modal = h.show();
  assert.ok(modal);
  h.plugin.onunload();
  await modal.start();
  assert.equal(h.calls.length, 0);
  assert.equal(h.plugin.uploadModal, null);
});

test("settings links carry only static referral labels and no network request is made on load", async () => {
  const h = await setup();
  h.plugin.tab.display();
  const linkList = h.plugin.tab.containerEl.children.find(child => child.type === "p" &&
    child.children.some(item => item.type === "a"));
  assert.equal(linkList.children.length, 2);
  for (const link of linkList.children) {
    const url = new URL(link.options.href);
    assert.equal(url.searchParams.get("utm_source"), "obsidian");
    assert.equal(url.searchParams.get("utm_medium"), "plugin");
    assert.equal([...url.searchParams.keys()].length, 2);
    assert.match(url.hostname, /^www\.superbed\.cc$/);
  }
  assert.equal(h.calls.length, 0);
});

test("an API key switch after confirmation dialog opened prevents sending stale credentials", async () => {
  const h = await setup();
  const modal = h.openWith([mockFile()]);
  h.plugin.settings.ccApiSecret = "key-cn";
  await modal.start();
  assert.equal(h.calls.length, 0);
  assert.match(modal.status.text, /API key changed/);
});
