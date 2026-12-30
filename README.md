# Superbed Image Uploader

Upload images from your device or an image-only clipboard paste to Superbed, and
insert HTTPS image links into the active Markdown note. It does not require
PicGo or another helper application.

## Requirements and cost

- Obsidian 1.11.4 or later (uses the native Secret Storage API).
  For real API keys, use a current version with encrypted Secret Storage
  available; desktop encryption was introduced in
  [Obsidian 1.11.5](https://obsidian.md/changelog/2026-01-20-desktop-v1.11.5/).
- A Superbed account and API key, with an API-enabled subscription. API access
  is a paid Superbed service (Lite or higher); the plugin itself is free and
  open source. Check the [current pricing and account options](https://www.superbed.cc/?utm_source=obsidian&utm_medium=plugin)
  before purchasing.
- Internet access for upload and for viewing the hosted images.

## Configuration

1. Install and enable the community plugin after publication. Before publication,
   use the manual installation steps below.
2. Open **Settings → Superbed Image Uploader**.
3. Select or create your **Superbed .cc API key** using Obsidian's built-in
   Secret Storage selector. Get the key from your own
   [Superbed .cc account](https://www.superbed.cc/?utm_source=obsidian&utm_medium=plugin).
   See the [API documentation](https://www.superbed.cc/help?utm_source=obsidian&utm_medium=plugin).
   Keys selected in older previews are not reused automatically. Explicitly
   select your .cc key before uploading. Before entering a real key, check
   Obsidian's **Settings → Keychain** and ensure Secret Storage encryption is
   available on your device. If Obsidian reports **Secrets are not encrypted**,
   do not enter a real key until you have enabled or restored OS-backed
   encryption.
4. Optionally enable **Offer upload on image paste**. This is off by default.


## Usage

- Open a Markdown note, then run **Superbed Image Uploader: Upload images and
  insert links** from the command palette.
- Choose 1–10 PNG, JPEG, GIF, WebP, AVIF or BMP files, each no larger than
  20 MiB. You can choose files from outside your vault using the file picker.
- Review the destination and select **Upload and insert links**. The plugin
  uploads one file at a time and inserts Markdown links in selection order after
  the cursor or the end of the selected text. Existing note text is not replaced.
- With the optional paste setting enabled, paste an image-only clipboard into
  an open note with no selection. Confirm in the same upload dialog. Text and
  mixed-content pastes retain their normal behavior. If you cancel a paste
  confirmation, the note is unchanged; disable the setting to paste normally.
- If the note, selection, or active editor changes while uploading, successful
  links appear in a result dialog rather than being inserted into the wrong note.
  A failure stops the batch; already successful images remain accessible and
  no uploads are retried automatically. Review your Superbed account before
  retrying because a failed response does not prove that the server stored
  nothing. Closing the dialog stops further upload requests; the in-flight
  request may still finish.

## Privacy and network use

This plugin needs network access for its main function. Only when you explicitly
confirm an upload are the chosen image bytes (including embedded metadata),
sanitized filenames and media types, and the associated API key sent to the
fixed Superbed API endpoint:

- `https://api.superbed.cc/api/v1/upload/`

The request is HTTPS multipart form data with the key in the `X-API-Key` header.
The destination is fixed in code. The plugin uses standard Web Fetch with redirects disabled, CORS enabled,
cookies omitted and referrers suppressed. It does not fall back to a
redirect-following request. If the request fails due to redirects or CORS,
check the endpoint's compatibility before uploading again. The plugin rejects
non-success responses and inserts the original validated HTTPS URL returned
by the API without rewriting the hostname, path or query. It never logs request details. The
plugin stores only secret names and non-sensitive preferences in its data file;
actual keys are managed through
[Obsidian Secret Storage](https://docs.obsidian.md/plugins/guides/secret-storage),
not stored by this plugin in vault data. On supported desktop configurations,
Obsidian uses operating-system-backed encryption for Secret Storage on disk.
This plugin does not configure or guarantee that encryption; the host may
warn that it is unavailable. Encryption at rest does not stop other
installed plugins from accessing secrets, so only install plugins you trust.

An HTTPS image link can be public and anyone with the link may be able to view
the image. Rendering the link in a note also causes Obsidian to retrieve the
hosted image. Do not upload confidential material. Superbed may retain uploaded
data according to its [Terms of service](https://www.superbed.cc/terms).
See the [Superbed privacy policy](https://www.superbed.cc/privacy?lang=en-US)
for account, upload and service-log data handling.

The optional account and documentation links include a non-identifying source label
(`utm_source=obsidian&utm_medium=plugin`) so Superbed can distinguish referrals;
these links make a request only when you click them. No plugin telemetry, ads,
third-party SDKs, background uploads, vault scan,
automatic network fetch on startup, original file deletion or vault-wide
replacement are included. The current editor's text is compared locally to
detect concurrent changes, but is never transmitted.

## Manual installation (for testing)

1. Download the release assets `main.js`, `manifest.json` and `styles.css`
   from the project release.
2. Put these files in `.obsidian/plugins/superbed-image-uploader/` inside a
   disposable test vault (not your working vault).
3. Reload Obsidian and enable the plugin in Settings → Community plugins.

## Development

Original MIT-licensed JavaScript. The external module is Obsidian's own API.
No runtime or build dependencies are bundled.

```sh
npm ci
npm test
npm run build
```

The deterministic build copies `src/main.js` to the root `main.js`. The root
manifest and styles are packaged as-is. Tests run against a simulated Obsidian
host and check the upload, paste confirmation, and editor mutation workflows
without network access or real secrets. Native desktop/mobile UI testing is
separate from the automated tests.

## Support

Contact [Superbed support](https://www.superbed.cc/contact) or
support@superbed.cn for product and API questions. For plugin bugs, use the
repository's issue tracker after publication.

This is a Superbed community integration, not an Obsidian first-party plugin.
License: [MIT](LICENSE).
