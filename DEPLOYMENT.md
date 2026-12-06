# Deploying NextMove

NextMove is a static application. It does not require a backend, account service, database
server, build step, or remote API.

## Requirements

- Host all files over HTTPS.
- Preserve the repository-relative paths in `index.html`, `manifest.webmanifest`, `sw.js`,
  and module imports.
- Serve `.webmanifest` with `application/manifest+json` where configurable.
- Serve JavaScript with `text/javascript`.
- Serve the local font files with `font/ttf`.
- Do not place the app under a subdirectory unless both `start_url` and `scope` are updated
  and the service-worker path matches that directory.

## Local development

```powershell
npm start
```

Open `http://localhost:8080/`. The local server is only for development and static-file testing.
Set `PORT` if another port is needed:

```powershell
$env:PORT=9090
npm start
```

## Static deployment

1. Upload the repository files without excluding `assets/`, `src/`, `manifest.webmanifest`,
   `offline.html`, `offline.css`, or `sw.js`.
2. Configure the host to serve `index.html` for navigation requests.
3. Enforce HTTPS and verify that the manifest, icons, service worker, modules, and font files
   return successful responses with the correct MIME types.
4. Open the deployed origin once while online so the service worker can cache the app shell.

No build output is required. This project is already native HTML, CSS, and JavaScript.

## Service-worker updates

The cache name in `sw.js` is versioned. When application-shell files change:

1. Update the cache name in `sw.js`.
2. Deploy the complete static file set.
3. Reload an existing installation.
4. Confirm the update banner appears and that reload is initiated only when convenient.

NextMove does not automatically replace an open editor or discard in-progress form state.
The update banner asks for confirmation before a reload when a dialog is open.

## Verify installation and offline use

1. Open the app successfully over HTTPS.
2. Wait for service-worker activation.
3. Confirm the browser reports the app as installable.
4. Switch to offline mode.
5. Reload the app.
6. Open Today, Calendar, Focus, and Review.
7. Create and edit tasks offline.
8. Reload again and confirm the IndexedDB records remain.

Keep browser storage and backups: clearing site data removes IndexedDB records. The application
provides a JSON export/import flow for recovery.
