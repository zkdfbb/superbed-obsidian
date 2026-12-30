"use strict";

const {
  Plugin, PluginSettingTab, Setting, SecretComponent, Modal, Notice,
  MarkdownView
} = require("obsidian");

const ENDPOINTS = Object.freeze({
  international: "https://api.superbed.cc/api/v1/upload/",
  china: "https://api.superbed.cn/api/v1/upload/"
});
const REGION_LABEL = Object.freeze({
  international: "International (.cc)",
  china: "China mainland (.cn)"
});
const MIME_EXT = Object.freeze({
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif",
  "image/webp": "webp", "image/avif": "avif", "image/bmp": "bmp"
});
const EXT_MIME = Object.freeze({
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  webp: "image/webp", avif: "image/avif", bmp: "image/bmp"
});
const IMAGE_ACCEPT = Object.keys(MIME_EXT).join(",");
const MAX_FILES = 10;
const MAX_BYTES = 20 * 1024 * 1024;

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function normalizeSettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    region: hasOwn(ENDPOINTS, source.region) ? source.region : "international",
    internationalSecret: typeof source.internationalSecret === "string" ? source.internationalSecret : "",
    chinaSecret: typeof source.chinaSecret === "string" ? source.chinaSecret : "",
    promptOnPaste: source.promptOnPaste === true
  };
}

class UploadProblem extends Error {
  constructor(message) {
    super(message);
    this.name = "UploadProblem";
  }
}

function fileInfo(file) {
  if (!file || !Number.isInteger(file.size) || file.size < 1 || file.size > MAX_BYTES) {
    throw new UploadProblem("Choose a non-empty image no larger than 20 MiB.");
  }
  const mimeRaw = typeof file.type === "string" ? file.type.toLowerCase() : "";
  const basename = String(file.name || "").split(/[\\/]/).pop() || "";
  // Restrict MIME and filenames; do not send a path or permit multipart header injection.
  const ext = (basename.match(/\.([A-Za-z0-9]+)$/) || [])[1]?.toLowerCase();
  const mime = hasOwn(MIME_EXT, mimeRaw)
    ? mimeRaw
    : (!mimeRaw && ext && hasOwn(EXT_MIME, ext) ? EXT_MIME[ext] : null);
  if (!mime) throw new UploadProblem("Supported images: PNG, JPEG, GIF, WebP, AVIF, and BMP.");
  const cleaned = basename.replace(/[\x00-\x1f\x7f"\\]/g, "_").trim().slice(0, 180);
  const filename = cleaned || "image." + MIME_EXT[mime];
  return { filename, mime };
}

function validateFiles(files) {
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES) {
    throw new UploadProblem("Choose between 1 and 10 images per upload.");
  }
  for (const file of files) fileInfo(file);
}

function boundary() {
  const bytes = new Uint8Array(18);
  // Standard Web Crypto in Obsidian's Electron and mobile WebView.
  crypto.getRandomValues(bytes);
  return "SuperbedBoundary" + Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

async function multipart(file) {
  const { filename, mime } = fileInfo(file);
  const blob = new Uint8Array(await file.arrayBuffer());
  if (blob.byteLength !== file.size) throw new UploadProblem("The selected image could not be read completely.");
  const token = boundary();
  const encoder = new TextEncoder();
  const prefix = encoder.encode("--" + token + "\r\nContent-Disposition: form-data; name=\"files\"; filename=\"" + filename + "\"\r\nContent-Type: " + mime + "\r\n\r\n");
  const suffix = encoder.encode("\r\n--" + token + "--\r\n");
  const bytes = new Uint8Array(prefix.length + blob.length + suffix.length);
  bytes.set(prefix, 0);
  bytes.set(blob, prefix.length);
  bytes.set(suffix, prefix.length + blob.length);
  return { contentType: "multipart/form-data; boundary=" + token, body: bytes.buffer };
}

function safeHostedUrl(raw) {
  if (typeof raw !== "string" || raw.length > 8192 || /[\s\x00-\x1f\x7f<>\\]/.test(raw)) {
    throw new UploadProblem("Superbed returned an invalid image link.");
  }
  let url;
  try { url = new URL(raw); } catch (_) {
    throw new UploadProblem("Superbed returned an invalid image link.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash || !url.hostname) {
    throw new UploadProblem("Superbed did not return a safe HTTPS image link.");
  }
  return url.href;
}

async function parseUploadResponse(response) {
  if (!response || response.status < 200 || response.status >= 300) {
    if (response && [401, 403].includes(response.status)) {
      throw new UploadProblem("API access denied. Check the API key, selected region, and subscription.");
    }
    if (response && response.status === 429) {
      throw new UploadProblem("Upload limit reached. Try again later.");
    }
    throw new UploadProblem("Superbed could not accept this image. Check your network and account quota.");
  }
  let data;
  try { data = await response.json(); } catch (_) {
    throw new UploadProblem("Superbed returned an unexpected response.");
  }
  if (!data || data.success !== true || data.total !== 1 || data.succeed !== 1 ||
      data.failed !== 0 || !Array.isArray(data.files) || data.files.length !== 1) {
    throw new UploadProblem("Superbed did not confirm a successful image upload.");
  }
  const result = data.files[0];
  if (!result || typeof result.id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(result.id)) {
    throw new UploadProblem("Superbed returned an unexpected file identifier.");
  }
  return { id: result.id, url: safeHostedUrl(result.url) };
}

async function uploadImage(region, key, file) {
  if (!hasOwn(ENDPOINTS, region)) throw new UploadProblem("Choose a supported Superbed region.");
  if (typeof key !== "string" || !key.trim() || /[\r\n]/.test(key)) {
    throw new UploadProblem("Set an API key for this region in Superbed Image Uploader settings.");
  }
  const parts = await multipart(file);
  let response;
  try {
    // Web Fetch deliberately fails closed on redirects. requestUrl lacks
    // explicit redirect control and could forward the custom API-key header.
    response = await fetch(ENDPOINTS[region], {
      method: "POST",
      headers: { "X-API-Key": key.trim(), "Accept": "application/json",
        "Content-Type": parts.contentType },
      body: parts.body,
      mode: "cors",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store"
    });
    if (response.redirected || (response.url && response.url !== ENDPOINTS[region])) {
      throw new UploadProblem("Upload destination did not match the selected Superbed endpoint.");
    }
  } catch (_) {
    // Raw errors can contain request details. Never log them or the key.
    throw new UploadProblem("Could not reach Superbed securely. Check your connection; upload redirects are not allowed.");
  }
  return parseUploadResponse(response);
}

function markdownFor(results) {
  // Angle-bracket destinations avoid ambiguities if a returned link contains parentheses.
  return results.map(result => "![image](<" + result.url + ">)").join("\n");
}

function positionEqual(a, b) {
  return a && b && a.line === b.line && a.ch === b.ch;
}

function clipboardImages(evt) {
  const clipboard = evt.clipboardData;
  if (!clipboard) return [];
  // Do not intercept rich/text pastes, which could contain content the user expects.
  try {
    if (clipboard.getData("text/plain") || clipboard.getData("text/html")) return [];
    const listed = Array.from(clipboard.files || []);
    const files = listed.length ? listed : Array.from(clipboard.items || [])
      .filter(item => item.kind === "file")
      .map(item => item.getAsFile());
    validateFiles(files);
    return files;
  } catch (_) {
    return [];
  }
}

class UploadModal extends Modal {
  constructor(app, plugin, context, initialFiles) {
    super(app);
    this.plugin = plugin;
    this.context = context;
    this.files = initialFiles || [];
    this.running = false;
    this.closed = false;
    this.region = plugin.settings.region;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "Upload images to Superbed" });
    contentEl.createEl("p", {
      text: "Upload only images you intend to share. Anyone with a returned image URL may be able to view it. Destination: " + REGION_LABEL[this.region] + "."
    });
    this.status = contentEl.createEl("p", { cls: "superbed-upload-status", attr: { role: "status" } });
    this.input = contentEl.createEl("input", {
      cls: "superbed-upload-file-input",
      attr: { type: "file", multiple: "", accept: IMAGE_ACCEPT, "aria-label": "Choose images to upload" }
    });
    this.input.addEventListener("change", () => {
      this.files = Array.from(this.input.files || []);
      this.refresh();
    });
    new Setting(contentEl).addButton(button => {
      this.uploadButton = button;
      button.setButtonText("Upload and insert links").setCta().onClick(() => { void this.start(); });
    }).addButton(button => button.setButtonText("Cancel").onClick(() => this.close()));
    this.refresh();
  }
  refresh() {
    let message;
    let valid = true;
    try {
      validateFiles(this.files);
      message = this.files.length + " image(s) selected. Files are not sent until you choose Upload.";
    } catch (err) {
      valid = false;
      message = this.files.length ? err.message : "Choose up to 10 images, 20 MiB each.";
    }
    if (this.status) this.status.setText(message);
    if (this.uploadButton) this.uploadButton.setDisabled(!valid || this.running);
  }
  async start() {
    if (this.running || this.plugin.busy || this.closed) return;
    let key;
    try {
      validateFiles(this.files);
      if (this.region !== this.plugin.settings.region) {
        throw new UploadProblem("The configured region changed. Reopen the upload dialog.");
      }
      key = this.plugin.secretFor(this.region);
    } catch (err) {
      if (this.status) this.status.setText(err instanceof UploadProblem ? err.message : "Choose valid images and configure an API key.");
      return;
    }
    this.running = true;
    this.plugin.busy = true;
    this.uploadButton.setDisabled(true);
    this.input.disabled = true;
    const files = this.files.slice();
    const results = [];
    let errors = [];
    try {
      for (let index = 0; index < files.length; index++) {
        if (this.closed || this.plugin.stopped) break;
        this.status.setText("Uploading " + (index + 1) + " of " + files.length + "…");
        try {
          results.push(await uploadImage(this.region, key, files[index]));
        } catch (err) {
          errors.push("Image " + (index + 1) + ": " + (err instanceof UploadProblem ? err.message : "Upload failed."));
          // Authentication, quota, or other failures should not burn the rest of the batch.
          break;
        }
      }
      if (this.plugin.stopped) return;
      const uncompleted = files.length - results.length;
      const changed = this.closed || !this.plugin.editorStillMatches(this.context);
      const links = markdownFor(results);
      let inserted = false;
      if (links && !changed) {
        try {
          this.context.editor.replaceRange(links, this.context.position, this.context.position);
          inserted = true;
        } catch (_) {
          // Keep successful links recoverable even if the editor closes during insertion.
        }
      }
      const closedByUser = this.closed;
      // Close only after snapshots of user cancellation and editor state.
      // onClose cannot invalidate the final result or suppress error messages.
      if (!this.closed) this.close();
      if (results.length) {
        const message = inserted
          ? "Inserted " + results.length + " image link(s)."
          : "Uploaded " + results.length + " image(s); the editor changed or the dialog closed. Copy the successful links manually.";
        if (!inserted || uncompleted) {
          new ResultModal(this.app, this.plugin, links, message, errors, uncompleted).open();
        } else new Notice(message);
      } else if (errors.length && !closedByUser) {
        new Notice(errors[0] + " No note text was replaced.");
      } else if (uncompleted && !closedByUser) {
        new Notice("Upload cancelled. No note text was replaced.");
      }
    } finally {
      this.plugin.busy = false;
      this.running = false;
      key = undefined;
    }
  }
  onClose() {
    this.closed = true;
    this.contentEl.empty();
    this.files = [];
    if (this.plugin.uploadModal === this) this.plugin.uploadModal = null;
  }
}

class ResultModal extends Modal {
  constructor(app, plugin, links, message, errors, uncompleted) {
    super(app);
    this.plugin = plugin;
    this.links = links;
    this.message = message;
    this.errors = errors;
    this.uncompleted = uncompleted;
  }
  onOpen() {
    this.plugin.resultModal = this;
    this.contentEl.createEl("h2", { text: "Superbed upload result" });
    this.contentEl.createEl("p", { text: this.message });
    if (this.uncompleted) this.contentEl.createEl("p", {
      text: this.uncompleted + " image(s) were not confirmed as uploaded. Recheck your Superbed account before retrying; no automatic retries are made.",
      cls: "superbed-upload-status"
    });
    for (const message of this.errors) this.contentEl.createEl("p", {
      text: message, cls: "superbed-upload-status"
    });
    const field = this.contentEl.createEl("textarea", {
      cls: "superbed-upload-result",
      attr: { readonly: "", "aria-label": "Successful Markdown image links" }
    });
    field.value = this.links;
    new Setting(this.contentEl).addButton(button => button.setButtonText("Copy links").setCta().onClick(async () => {
      try {
        await navigator.clipboard.writeText(this.links);
        new Notice("Copied image links.");
      } catch (_) {
        field.focus();
        field.select();
        new Notice("Select and copy the links from the text box.");
      }
    }));
  }
  onClose() {
    this.contentEl.empty();
    this.links = "";
    if (this.plugin.resultModal === this) this.plugin.resultModal = null;
  }
}

class SuperbedSettingsTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("p", {
      text: "Superbed account and an API-enabled subscription are required. Uploaded images may be publicly accessible by their links."
    });
    const links = containerEl.createEl("p");
    for (const [label, url] of [
      ["International account", "https://www.superbed.cc/?utm_source=obsidian&utm_medium=plugin"],
      ["China mainland account", "https://www.superbed.cn/?utm_source=obsidian&utm_medium=plugin"],
      ["API documentation", "https://www.superbed.cn/help?utm_source=obsidian&utm_medium=plugin"]
    ]) {
      const link = links.createEl("a", { text: label, href: url });
      link.setAttribute("rel", "noopener noreferrer");
      link.addClass("superbed-account-link");
    }
    new Setting(containerEl).setName("Region")
      .setDesc("Select the API endpoint associated with your account.")
      .addDropdown(dropdown => dropdown
        .addOption("international", "International (.cc)")
        .addOption("china", "China mainland (.cn)")
        .setValue(this.plugin.settings.region)
        .onChange(async value => {
          if (!hasOwn(ENDPOINTS, value)) return;
          this.plugin.settings.region = value;
          await this.plugin.saveSettings();
        }));
    for (const [region, settingName] of [
      ["international", "internationalSecret"], ["china", "chinaSecret"]
    ]) {
      new Setting(containerEl).setName(REGION_LABEL[region] + " API key")
        .setDesc("Select or create a key in Obsidian Secret Storage. Only the secret name is stored in the plugin settings.")
        .addComponent(el => new SecretComponent(this.app, el)
          .setValue(this.plugin.settings[settingName])
          .onChange(async value => {
            this.plugin.settings[settingName] = typeof value === "string" ? value : "";
            await this.plugin.saveSettings();
          }));
    }
    new Setting(containerEl).setName("Offer upload on image paste")
      .setDesc("Off by default. For image-only clipboard pastes, show a confirmation before sending. Text and mixed-content pastes are untouched.")
      .addToggle(toggle => toggle.setValue(this.plugin.settings.promptOnPaste).onChange(async value => {
        this.plugin.settings.promptOnPaste = value === true;
        await this.plugin.saveSettings();
      }));
  }
}

class SuperbedImageUploader extends Plugin {
  async onload() {
    this.settings = normalizeSettings(await this.loadData());
    this.busy = false;
    this.stopped = false;
    this.uploadModal = null;
    this.resultModal = null;
    this.addSettingTab(new SuperbedSettingsTab(this.app, this));
    this.addCommand({
      id: "upload-images",
      name: "Upload images and insert links",
      editorCallback: (editor, ctx) => this.openUpload(editor, ctx)
    });
    this.registerEvent(this.app.workspace.on("editor-paste", (evt, editor, ctx) => {
      if (!this.settings.promptOnPaste || evt.defaultPrevented || this.busy || this.uploadModal ||
          !editor || editor.getSelection() || !ctx?.file || !this.hasSecret()) return;
      const files = clipboardImages(evt);
      if (!files.length) return;
      if (this.openUpload(editor, ctx, files)) evt.preventDefault();
    }));
  }
  onunload() {
    this.stopped = true;
    this.uploadModal?.close();
    this.resultModal?.close();
  }
  async saveSettings() {
    // Allowlist settings; never persist any secret value in the vault.
    try { await this.saveData(normalizeSettings(this.settings)); }
    catch (_) { new Notice("Could not save Superbed settings."); }
  }
  secretFor(region) {
    const name = region === "china" ? this.settings.chinaSecret : this.settings.internationalSecret;
    if (!name || !this.app.secretStorage) {
      throw new UploadProblem("Set an API key for this region in Superbed Image Uploader settings.");
    }
    const key = this.app.secretStorage.getSecret(name);
    if (typeof key !== "string" || !key.trim() || /[\r\n]/.test(key)) {
      throw new UploadProblem("Set a valid API key for this region in Superbed Image Uploader settings.");
    }
    return key;
  }
  hasSecret() {
    try { return Boolean(this.secretFor(this.settings.region)); } catch (_) { return false; }
  }
  openUpload(editor, ctx, files) {
    if (this.stopped || this.busy || this.uploadModal || this.resultModal) {
      new Notice("Finish the current Superbed upload first.");
      return false;
    }
    if (!ctx?.file || !editor) return false;
    if (!this.hasSecret()) {
      new Notice("Configure an API key in Superbed Image Uploader settings first.");
      return false;
    }
    const position = editor.getCursor("to");
    const context = {
      editor, file: ctx.file, path: ctx.file.path,
      position: { line: position.line, ch: position.ch },
      selection: editor.getSelection(),
      value: editor.getValue()
    };
    this.uploadModal = new UploadModal(this.app, this, context, files);
    this.uploadModal.open();
    return true;
  }
  editorStillMatches(context) {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    // Don't modify a different note, an edited note, or a new cursor position.
    return active?.editor === context.editor && active.file === context.file &&
      active.file.path === context.path &&
      context.editor.getValue() === context.value &&
      context.editor.getSelection() === context.selection &&
      positionEqual(context.editor.getCursor("to"), context.position);
  }
}

module.exports = SuperbedImageUploader;
