# Tab Out

A Safari browser extension for managing and cleaning up your tabs.

<img src="Tab Out/Shared (Extension)/Resources/images/icon-128.png" width="64" alt="Tab Out icon" />

## Features

- **Duplicate detection** — Detects tabs with the same URL in real time and shows a badge count on the toolbar icon
- **Domain grouping** — Groups tabs by website with favicon and smart site name extraction
- **Collapse / Expand** — Collapse groups to reduce visual noise; state is remembered across sessions
- **Batch close** — Close all duplicates at once (keeps the newest tab), or select specific tabs to close
- **Undo** — Accidentally closed something? An undo toast lets you restore the last batch
- **Search & filter** — Live search by title or URL; toggle to show only duplicate tabs
- **Custom naming** — Rename any site group to whatever you want
- **Dark mode** — Fully supported

## Screenshots

> Open the extension popup from the Safari toolbar to see all your tabs organized by site.

## Installation

This extension requires **Xcode** and **macOS** to build and run.

1. Clone this repo
2. Open `Tab Out/Tab Out.xcodeproj` in Xcode
3. Select the **My Mac** scheme and click **Run**
4. In Safari, go to **Settings → Extensions** and enable **Tab Out**
5. If the extension doesn't appear, enable **Develop → Allow Unsigned Extensions** in Safari's menu bar

## Project Structure

```
Shared (Extension)/Resources/
├── manifest.json       # Extension manifest (MV2)
├── background.js       # Real-time badge update logic
├── popup.html          # Popup UI shell
├── popup.js            # All UI logic
├── popup.css           # Styles + dark mode
└── images/             # Extension icons (16px – 1024px)
```

## Tech

- Vanilla JavaScript, HTML, CSS
- WebExtension API (Manifest V2)
- Safari / Xcode packaging
- `localStorage` for state persistence

## License

MIT
