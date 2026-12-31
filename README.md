# YT2MP3

Paste a YouTube video or playlist link, pick a quality, get MP3 files. Each file has the video's thumbnail as cover art and the uploading channel as the artist.

## Run it

There are two ways. Neither needs anything to be installed first.

### Ready-made package (recommended)

Get the file for your system from the [Releases page](https://github.com/seantsukim/YT2MP3/releases/latest), unpack it, and open what's inside. Everything is included, so it starts straight away.

| System | Download | Then open |
| --- | --- | --- |
| Windows 10 or 11 | `windows-x64.zip` (`windows-arm64.zip` for ARM processors) | `YT2MP3.exe` |
| macOS 13.5 or newer | `macos-arm64.zip` (`macos-x64.zip` for Macs with an Intel processor) | `YT2MP3.app` |
| Linux (glibc) | `linux-x64.tar.gz` (`linux-arm64.tar.gz` for ARM processors) | `start-linux.sh` |

On Windows, extract the ZIP before you open the `.exe`. To check a download, compare its SHA-256 checksum with `SHA256SUMS.txt` on the same page.

### Source version

[Download the ZIP](https://github.com/seantsukim/YT2MP3/archive/refs/heads/main.zip), extract it, and double-click `YT2MP3.exe`, `YT2MP3.app` or `start-linux.sh`. The first start downloads what the app needs into its own folder and takes a minute or two. If your system blocks the file, use `Start on Windows.bat`, `Start on Mac.command`, or `bash start-linux.sh` in a terminal.

### Both versions

The app opens in your browser. Close the browser page and it stops. If a ZIP is still saving, it finishes first.

**Security warnings.** The app isn't signed by a registered developer, so your system may warn you the first time. On Windows choose **More info → Run anyway**. On a Mac, go to **System Settings → Privacy & Security** and choose **Open Anyway**. If the Mac app of the source version then says it can't find its folder, open `Start on Mac.command` once.

**New versions.** When there is a new version of the app, the page says so and links to it. Nothing is installed without you. For this, the app asks GitHub for the latest version number when the page opens. It sends nothing about you or your videos.

### Desktop shortcut

- **Windows:** the first start makes `YT2MP3 shortcut`, which you can move anywhere.
- **Linux:** the first start makes `YT2MP3.desktop` (you may have to right-click it and choose **Allow Launching**).
- **macOS:** move `YT2MP3.app` wherever you like. With the source version, hold Option while dragging it, to make a copy.

If you move the app's folder, start it once from there and use the new shortcut.

### What it uses, and where

- [Node.js](https://nodejs.org), which runs the app
- [yt-dlp](https://github.com/yt-dlp/yt-dlp), which downloads from YouTube. The app looks for a new version every week.
- [ffmpeg](https://ffmpeg.org), which makes the MP3s

See [THIRD-PARTY.md](THIRD-PARTY.md) for their licences.

| | Source version | Ready-made package |
| --- | --- | --- |
| Tools | Downloaded into `runtime/` and `node_modules/` | Included |
| New yt-dlp | Replaces the old one | Saved in your user data folder |
| New Node, ffmpeg or app | Replace the app's files with the new ones; the rest follows on the next start | Download the new package |
| To remove it | Delete the folder | Delete the folder or app, and the user data folder |

The user data folder is `%LOCALAPPDATA%\YT2MP3` on Windows, `~/Library/Application Support/YT2MP3` on macOS and `~/.local/share/YT2MP3` on Linux. On macOS, the messages of the last start are in `~/Library/Logs/YT2MP3.log`.

### For developers

With your own Node.js 22 or newer, `npm install` and `npm start` also work. Started that way, the app runs until you press Ctrl+C. See the [developer guide](#developer-guide) below.

## Good to know

- **Quality** is the MP3 bitrate, 64 to 320 kbps. YouTube's own audio is around 130–160 kbps, so going above 192 makes bigger files, not better sound.
- **A video link that is also part of a playlist** gives you the video. A link under the title switches to the whole playlist.
- **Playlists** arrive as one ZIP. You can untick videos first, save files one by one, and retry any that failed. The limit is 500 videos.
- **Files on the server** are deleted an hour after a job finishes, and whenever the app starts or stops.
- **Being polite to YouTube:** at most two downloads at once, a pause between requests, back-off on errors, and repeated lookups are answered from memory for 10 minutes.

## When something fails

- **"YouTube changed something"**: this happens every few weeks or months. Close the app and open it again, and it updates itself. If that doesn't help, yt-dlp usually has a fix within a few days.
- **"Prove it isn't a bot"**: YouTube distrusts the network. This is common on cloud servers and VPNs, and rare at home. Wait, then retry.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Port to listen on |
| `HOST` | `127.0.0.1` | Set to `0.0.0.0` to allow other devices. There is no login, so only do this on a network you trust. |
| `YT2MP3_BROWSER` | | Set to `none` to keep the launchers from opening the browser |

Other websites can't use the app: it only answers to `localhost`, this computer's own name and IP addresses. To run it behind a domain name, see `server/guard.js`.

## Developer guide

Every source file starts with a comment that explains its job and the reasons behind its design. This section shows how they fit together.

```
launcher ──> scripts/launch.js ──> server/start.js ──> server/app.js <──> public/app.js
                 │                                         │                (browser)
                 ├─ setup.js ──> tools.js                  ├─ guard.js     refuses other websites
                 └─ shortcuts.js                           ├─ links.js     reads links
                                                           ├─ updates.js   looks for a new version
                                                           ├─ jobs.js      queue ──> ytdlp.js ──> yt-dlp, ffmpeg
                                                           └─ presence.js  stops with the page
```

Good files to read first: `server/app.js` (the API), then `server/jobs.js`, then `server/ytdlp.js`.

| I want to change... | Look at |
| --- | --- |
| Tags, cover art or audio format | `downloadArgs()` in `server/ytdlp.js` |
| The choice of qualities | `QUALITIES` in both `server/ytdlp.js` and `public/app.js` |
| Which links are accepted | `server/links.js` |
| Error messages | `friendlyError()` in `server/ytdlp.js` |
| How many downloads run at once | `concurrency` in `server/jobs.js` |
| How long files are kept | `ttlMs` in `server/jobs.js` |
| How soon the app stops after closing the page | `server/presence.js` |
| How the page looks | `public/style.css`, starting with the colours at the top |
| The version of Node | `scripts/node-version.txt` |
| The version of ffmpeg | `scripts/tools.js` |
| Who may use the server | `server/guard.js` |
| Where new versions are announced from | `REPOSITORY` in `server/updates.js` |
| What a package contains | `scripts/package.js` |
| Where files are stored | `server/binaries.js` |
| The icon | `assets/` and `YT2MP3.app/Contents/Resources/icon.icns`, then run `launchers/build.sh` |

JSON files can't contain comments, so here is what `package.json` defines:

| Command | What it does |
| --- | --- |
| `npm install` | Installs the two libraries, `express` (web server) and `yazl` (ZIP files), then runs `scripts/setup.js` (`postinstall`) |
| `npm start` | Runs `scripts/setup.js` (`prestart`), then the server |
| `npm test` | Runs the offline tests |
| `npm run test:youtube` | Tests against the real YouTube |
| `npm run test:smoke` | Starts the app for real through its launcher, and checks that it stops with the page |
| `npm run package` | Builds the ready-made package for this computer in `dist/` |
| `npm run update-ytdlp` | Looks for a new yt-dlp now |

`"type": "module"` makes Node treat every `.js` file as an ES module (`import` instead of `require`).

### Publishing a new version

1. Change `version` in `package.json` and `package-lock.json`, and push that to `main`.
2. On GitHub, open **Actions → Build → Run workflow**, and run it on `main`. (Pushing a tag with the same number, such as `v1.1.0`, does the same.)

GitHub then builds each package on its own kind of computer, starts it there, and publishes all six only if everything works. See `.github/workflows/build.yml`.

Packages don't update their Node, ffmpeg or libraries. So when one of those gets a security fix, publish a new version. The page then tells everyone who uses an older one.

## Tests

```bash
npm test
```

Runs offline, using the real yt-dlp and ffmpeg on locally generated audio.

```bash
npm run test:youtube
```

Converts a real video and the first video of a real playlist, then checks the bitrate, channel tag and cover.

Only download what you have the right to. YouTube's terms restrict downloading, and videos may be copyrighted.
