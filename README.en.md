# NotchShare · UOS, Windows and macOS

**Take your UOS laptop on the road and reach your Windows desktop.** Share files, a clipboard, a keyboard and a mouse. Manage websites and monitor SSH servers from a compact desktop island.

[简体中文](README.md) · [Latest release](https://github.com/WuLan-creator/NotchShare-OSS/releases/latest) · [Connect devices](docs/connections.md) · [Website integration](docs/website.md) · [Build from source](docs/build.md)

## Why I built NotchShare

My employer requires us to use Lenovo Kaitian (联想开天) computers running UnionTech UOS (统信 UOS). On business trips I needed to take the UOS laptop with me and still use a Windows computer at home or at the office. I built NotchShare to do that without carrying a second laptop.

At my desk, I can move the pointer from Windows across UOS to a Mac and paste a screenshot on another machine. When a website needs a decision, the island can show the request and accept a reply.

<p align="center">
  <img src="docs/images/islands-light.png" alt="Tasks in the light theme" width="48%">
  <img src="docs/images/islands.png" alt="Tasks in the dark theme" width="48%">
</p>

## Get the app

| Platform | Download | Install |
| --- | --- | --- |
| Windows x64 | [Setup EXE](https://github.com/WuLan-creator/NotchShare-OSS/releases/latest/download/NotchShare-Windows-x64-Setup.exe) | Install for the current user. |
| macOS Intel | [App ZIP](https://github.com/WuLan-creator/NotchShare-OSS/releases/latest/download/NotchShare-macOS-Intel.zip) | Unzip and drag the app to Applications. Allow only the OS permissions you need. |
| UOS / Debian amd64 | [DEB](https://github.com/WuLan-creator/NotchShare-OSS/releases/latest/download/notchshare-uos-amd64.deb) | Open in your package manager or use `sudo apt install ./notchshare-uos-amd64.deb`. Use an X11 session for desktop control. |

[Checksums](https://github.com/WuLan-creator/NotchShare-OSS/releases/latest/download/SHA256SUMS) · [Security](SECURITY.md) · [Release history](CHANGELOG.md)

The Windows installer has no Authenticode signature. The macOS app is ad hoc signed and has not been notarized. Check the release and its detached signature before installing. The public distribution has a separate profile and signed GitHub release channel.

### Getting started

The downloads above point to the latest published stable release. Check your installed version under **Settings → Updates & about**. Leave automatic updates on to migrate older installations to this repository using the original signing key and local profile.

**V1.4.2** fixes a spurious signature warning when the public app is already up to date. The app checks GitHub first. If the download fails, it can use a paired device after verifying the signature, release channel and file integrity.

**V1.4.1** lets you dismiss a high latency alert once or mute future latency alerts for that device. On macOS, the launcher widget shows individual application icons.

**V1.4** lets you open a new mail alert in the island, read, reply, forward, translate and save attachments. If a server connection fails, the status appears below its name and the three usage columns stay aligned.

**V1.3.1** restores your AI conversation and unsent text when you reopen the island. The server dashboard adds editable names and notes, saved login details and a history of recent checks.

You can [ask a question](#ask-your-first-question) and [monitor a website](#connect-a-website-you-maintain) on a single computer, even before pairing a second device.

- The Windows installer follows the display language. The app follows the system on all three platforms, with English as the fallback. Choose Simplified Chinese, Traditional Chinese, English or Japanese in **Settings → General → Language**. You can also enable **Launch at startup**.
- New installations start with six pages. They are To-do, Alerts, Clipboard, Files, AI chat and Websites. Upgrades keep your previous visibility and order. To bring back a hidden page or add Server monitoring and Toolbox, open **Settings → Manage pages** from the desktop app. Choose between one and eight pages and drag to reorder. Tabs divide the available width evenly. The panel stays at 584 × 582 pixels and adapts to smaller work areas. Reopening the island restores the last tab you selected.
- Scroll over the bottom bar to move one tab at a time. Scrolling stops at the first or last tab. Scroll over a header or the page to move its list. Use the pin to switch between floating and top docking.
- In **Settings → To-do settings**, choose a default time, hide presets, add custom delays such as 15 or 30 minutes and reorder by dragging or using the arrows. Disabling the default selects the first active option. Existing tasks keep their deadlines.
- Desktop pages link to their settings. Toolbox opens its layout editor directly. Enabling AI chat, Websites or Server monitoring reveals the corresponding settings. Hiding a page preserves your data.

### Ask your first question

Press **Ctrl + Alt + Space** or **⌘ + ⌥ + Space** on Mac and type “Write a short invitation to a team meeting.” The reply appears as it is generated. The shortcut can also open a hidden AI tab. Under **Settings → Island**, replace Space with J or K, or turn the shortcut off.

New installations include **10 free questions per local installation ID** by default. There is no sign-in or API key to set up. The app displays your remaining turns. Existing users keep their working accounts and model selections. Open **Settings → Models & accounts** to switch.

- **Free trial** sends text to Cloudflare Workers AI. Each question can contain up to 2,000 characters. The question and up to three recent exchanges can total 6,000 characters. The gateway streams text back over SSE and keeps no chat history. It stores salted digests of the random installation ID and IP address with usage counters. Avoid sensitive information. Shared service quotas and daily IP limits may temporarily restrict access even if you have turns left.
- **Account sign-in** lets you continue with a supported ChatGPT account through the official Codex client. You can also select the local helper for offline calculations, conversions and dates, or use an available [Ollama](https://docs.ollama.com/api/tags) model on this computer.
- **Developer options** expands to show your own API endpoint, model and key. Check the provider's pricing and privacy terms before sending a request.

### Choosing reminders

Open **Alerts → Reminder settings** or **Settings → Notifications**. Unfinished tasks at their deadline, website incidents, high CPU, RAM or disk use and high peer latency are enabled by default and can be switched separately. Server alerts include the server number and measured usage at 90% or higher. A round-trip time of 300 ms or more shows the peer and reading.

When the island is collapsed, the cat pulls down a small card. Hover to open the matching item. A highlight runs around the new card once, or appears as a still outline with reduced motion. Move away to collapse it. Your previous tab returns on the next open. The same ongoing high reading won't reopen the card on each sample. Do not disturb keeps reminders available for review. Interactive website requests can still open their own form when notifications are enabled.

Use **Alerts → Pause alerts** for 5 or 30 minutes, 1, 6 or 12 hours, or a full day. You can still view alerts. Select **Do not disturb → End pause** to resume early. The end time survives a restart. Ending a pause preserves your separate Do not disturb setting.

With no active alerts or during a pause, the top edge shows only a thin strip. When expanded, the cat tilts away from the pointer up to 45 degrees on each side, then follows it with its eyes.

### Use the clipboard on one computer

Open **Clipboard** on the island or desktop to see text and images copied since the app started, even without a paired device. Click a row to copy it again or double-click an image to enlarge it. Both views reflect deletions immediately.

- **Local clipboard history** is on by default. Pause it under **Clipboard → Clipboard settings**. Encrypted history is limited to three days, 1,024 items and 64 MiB. If secure storage is unavailable, history stays in memory for the current session. Locking the screen suspends capture and hides previews.
- **Sync across devices** is independent. After pairing, select a partner and enable sync on both computers. New copies are shared when connected. Reconnecting does not upload the offline history. Choosing a history entry counts as a new copy.
- Each item is limited to 20 MiB. The app skips private clipboard formats, some password patterns, pairing invitations and NotchShare webhook links. Other clipboard tools may still read copied links. Pause both features before handling sensitive content. Linux clipboard monitoring currently requires X11.

### Arrange your toolbox

Enable Toolbox in **Settings → Manage pages**, then click **Tools → Customize** on the island or open Toolbox on the desktop. Click a tool to use it inside the island, then choose **Back to toolbox** to return to the grid.

1. Drag apps from the right onto the 4 × 4 board. Scroll down for widgets. Click **+** to place an item in the first available space. The translucent preview is the same size as the final tile. Red outlines show occupied cells and the editor names the conflicting tools. Press Esc to cancel.
2. Drag to move or swap items of the same size. Click **−** or drag back to remove. The changes appear on the island immediately. You can undo the last change or restore the default layout.
3. Apps use one cell. Bookmarks, calculator, two clocks, notes and timer have 2 × 2 widgets. The 2 × 4 and 4 × 2 note widgets share the same note.
4. The first four distinct bookmarks show their notes or titles. Choose Bing, Google, Baidu or DuckDuckGo in the wide widget. Press Enter or click **Go** to open your default browser. The app remembers the engine. The clock shows the first two time zones in World Clock.
5. **Software** offers a 2 × 2 widget for the first four local shortcuts and a horizontal 4 × 2 widget for the first eight. Click the widget title to add an app or a folder. New shortcuts appear first. Use the arrows under **Manage** to reorder them. Click any icon on the island to open it. Removing a shortcut leaves the app or folder intact. The picker supports local executables and shortcuts on Windows, application bundles on macOS and system desktop entries on Linux. Shortcut arguments are ignored.
6. **Translate** needs no account. Clicking **Translate** or pressing Ctrl / ⌘ + Enter sends your text to [MyMemory](https://mymemory.translated.net/doc/usagelimits.php). Avoid sending sensitive content. If the service is offline or over quota, your text stays in the editor. The link to a web translator opens without your text. **Network** recognizes local and loopback addresses on this device. Public IP lookups send the entered address to UApi.
7. **File tools** calculates checksums locally. **Compress** keeps originals and skips larger or equal copies. **Convert** works with images and extracts media tracks. Video extraction requires FFmpeg. If it is missing, open the official website from the tool, install it and check again.

<p align="center">
  <img src="docs/images/tools.png" alt="Search, four bookmarks, app icons and two time zones" width="32%">
  <img src="docs/images/tool-widgets.png" alt="Bookmarks, note, calculator and timer widgets" width="32%">
  <img src="docs/images/tool-shortcuts.png" alt="Local folders and apps in the square and wide Software widgets" width="32%">
</p>

Common sites have built-in icons. When the widget is visible, the app can request <code>/favicon.ico</code> from other public HTTPS sites. The request omits the saved path, query and cookies. If the icon is unavailable, the first letter of the hostname appears instead.

## Control Windows from UOS or an Intel Mac

Before leaving, pair the two computers, grant remote access to the trusted client on the Windows host and test the connection. Keep the host online and check its sleep policy. For office work, choose **Remote Desktop (RDP)** and enter your Windows account password. The local console can lock. To work alongside someone at the Windows computer, share its current desktop instead. [Requirements and permissions](docs/connections.md#远程控制)

## Pair two computers

Open **My devices → Pair a device** or **Manage pairing** on both machines.

| Method | How it works |
| --- | --- |
| ID / invitation | On the same LAN, enter a nine-digit device ID and a six-digit authorization code. Across networks, create or paste a private two-minute invitation in the second section. Compare the confirmation codes on both devices. |
| LAN | Pick a nearby computer from the discovery list and approve pairing on both devices. |
| Tailscale | Enable it once on each device. Eligible devices signed in to the same account can pair automatically. |

Numeric IDs are local to the network. For remote pairing, use an invitation or Tailscale. Adding a device keeps your existing pairings. Select replacement only when retiring an old device.

The optional Tailscale flow detects the system client and offers an official download when needed. Windows has MSI, full installer and WinGet paths. Mac uses the standalone package with an App Store alternative. UOS uses a Debian package with an official Linux installation guide. OS approval and interactive sign-in may be required. Enable this mode on both computers and sign in with the same personal account. Eligible nodes verify ownership and exchange a pairing invitation automatically. Shared, tagged and expired nodes are excluded. Review remote access separately.

Tailscale can use direct or relayed connections. Performance depends on the path and available bandwidth. [Connection types](https://tailscale.com/docs/reference/connection-types)

## Dock the island

Choose a position in **Settings → Island**. The preview follows the live island.

- **Top** shows a strip centered at the top edge. Round-trip latency below 100 ms is green, 100 ms or more is red. Gray means no reading. The selected peer takes priority, with the slowest available online peer as a fallback.
- **Left or right** docks a vertical capsule at the center of the edge. It rotates through SSH hosts every three seconds, showing CPU, RAM and system disk use. Rotation reuses cached samples. An unavailable value is shown as a dash.
- **Floating** starts just below the top edge. Drag to reposition the island, or use **Reset to top** to recenter it.

Enable **Server monitoring** in **Settings → Manage pages**. The desktop dashboard compares CPU, memory, disk usage, uptime and load averages across hosts. Use the pencil to edit a name, location, note or expiry date. Open **Connection** to copy a login command or locate the private key file. **History** keeps the last 12 checks per host for the current session. The screenshots use sample data.

![Desktop dashboard with four servers, resource usage, load averages and last check times](docs/images/server-dashboard-en-US.png)

The island shows a compact overview alongside the other enabled tabs.

![Expanded island with eight tabs and CPU, RAM and disk usage for four sample servers](docs/images/servers-en-US.png)

## What you can do

- **Desktop island** moves, tucks into the top edge and opens on hover. Use light, dark or system appearance. The cat follows your pointer and typing. Hover between its eyes, stroke its head, click or double-click.
- **Files** supports file and folder transfers, incoming requests, progress and recent activity.
- **Clipboard** shares text and images between authorized machines. Review up to three days of bounded local history, click to copy again and double-click a thumbnail to enlarge.
- **Keyboard and mouse** follows a draggable layout of nearby computers. Enable sharing on trusted devices.
- **Remote control** supports console sessions and Windows RDP. RDP can lock the local console and requires an eligible Windows host, separate credentials and host configuration. On UOS, console hosting uses system x11vnc and RDP uses the user-installed FreeRDP Flatpak.
- **Tasks and reminders** share the same local list in the desktop app and the island. Set a deadline, priority and effort, then review upcoming work on the calendar.
- **Website monitoring** checks public URLs, receives alerts from scripts and handles approvals, short replies and manually entered verification codes from connected websites.
- **Server monitoring** reads Linux metrics over SSH. Review the host key fingerprint, then authenticate by private key or password. Passwords are session-only by default. Remembering one requires a secure system key store.
- **AI chat** opens directly in the input field. Choose the free trial, an existing account, the local helper or your own model.
- **Toolbox** has a 4 × 4 layout with Mail, a calculator, world clock, bookmarks, notes, timer and other utilities. Open a message from an alert or widget to read it, download attachments, translate, reply or forward. Connect via IMAP with optional SMTP. For Gmail and Outlook, **Sign in & sync** enables mail and alerts inside the island. **Open webmail** provides browser access only. [Mail setup](docs/mail.md#mail-setup)
- **Preferences** include startup, appearance, notifications, security and updates. Interface languages include Simplified Chinese, Traditional Chinese, English and Japanese.

## Connect a website you maintain

Open **Settings → Website management**. All three options work without opening an inbound port on the desktop.

| Goal | Choose | Steps |
| --- | --- | --- |
| Learn when a site stops responding | URL monitoring | Enter the homepage domain and select **Start monitoring**. Recognized sign-in redirects show online status and response time. This computer checks once a minute and alerts after three consecutive failures. |
| Receive job errors or set up approvals | Enable website interactions in one click | Click **One-click link** and paste the private link and prompt into the trusted AI that maintains your website. Watch for the website's test message. |
| Approve a request or enter a verification code | Developer options | Import a single-use `.notchshare` file or enter the site's address and pairing code. Check the domain and permissions before enabling interactive tasks. |

The copied prompt contains a private send-only URL. Keep it in the backend secret `NOTCHSHARE_WEBHOOK_URL`. The [integration instructions](docs/website-ai.md) ask your AI to run a real notification test. The approval preview is interactive and changes no permissions. Approving real requests requires the site's authenticated v2 integration and a separate grant. A typical JSON notification looks like this.

```json
{"title":"Import failed","message":"The source timed out"}
```

HTTP 200 with `{"delivered":true}` confirms client receipt. The island groups bursts of errors on the same link within a minute. The relay keeps no message history and cannot replay alerts missed while offline. If alerts are paused, check the delivery confirmation in Settings. To revoke a leaked URL, select **Manage links → Reset link** and update the variable on your server.

**Interactive sites** serve `POST enroll`, `GET snapshot` and `POST action` under `/notchshare/v2/` over public HTTPS on port 443. The desktop contacts the website directly. Only the example implementation uses loopback port 8765 behind the HTTPS reverse proxy. The reference connector issues a single-use file valid for ten minutes. Read-only is the default. The website must check permissions again when accepting replies.

[Python connector](examples/website/notchshare.py) · [Local interactive example](examples/site-connector-python/README.md) · [Nginx and button examples](docs/website.md)

## Help and feedback

Open **Settings → Help & feedback**. Sign in or register on GitHub in your browser, describe the issue in the app and review the draft on GitHub before posting. Maintainers see your report in [Issues](https://github.com/WuLan-creator/NotchShare-OSS/issues), where you can follow replies. Local features do not require a GitHub account.

Omit credentials, pairing information, logs and business screenshots. Use the [private reporting form](https://github.com/WuLan-creator/NotchShare-OSS/security/advisories/new) for vulnerabilities.

## Source and acknowledgements

See [CONTRIBUTING](CONTRIBUTING.md) and [third-party notices](THIRD_PARTY_NOTICES.md). The combined desktop distribution is available under the [GPL v3 or later with the included attribution terms](ui/eisland/LICENSE). Original NotchShare code retains its [MIT license](LICENSE). NotchShare Desktop is an independent project.

Copyright (C) 2026-present JNTMTMTM<br>
Copyright (C) 2026-present pyisland.com<br>
Original author: JNTMTMTM[](https://github.com/JNTMTMTM)

[Upstream eIsland](https://github.com/JNTMTMTM/eIsland)
