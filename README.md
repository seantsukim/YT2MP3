# YT2MP3

Paste a YouTube video or playlist link, pick a quality, get MP3 files. Each file has the video's thumbnail as cover art and the uploading channel as the artist.

## Run it

Nothing has to be installed first. [Download the ZIP](https://github.com/seantsukim/YT2MP3/archive/refs/heads/main.zip), extract it, and double-click the file for your system:

| System | Double-click | If that is blocked |
| --- | --- | --- |
| Windows 10 or 11 | `YT2MP3.exe` | `Start on Windows.bat` |
| macOS 13.5 or newer | `YT2MP3.app` | `Start on Mac.command` |
| Linux (glibc) | `start-linux.sh` | `bash start-linux.sh` in a terminal |

The first start downloads what the app needs into its own folder and takes a minute or two. After that it opens in your browser straight away. Close the browser page, or the launcher's window, and the app stops. If a ZIP is still saving, it finishes first.

**Security warnings.** The app isn't signed, so your system may warn you the first time. On Windows choose **More info → Run anyway**. On a Mac, go to **System Settings → Privacy & Security** and choose **Open Anyway**. If the Mac app then says it can't find its folder, open `Start on Mac.command` once.

### Desktop shortcut

The first start makes a shortcut that you can move anywhere:

- **Windows:** `YT2MP3 shortcut`
- **macOS:** hold Option and drag `YT2MP3.app` to the desktop to copy it
- **Linux:** `YT2MP3.desktop` (you may have to right-click it and choose **Allow Launching**)

If you move the app's folder, start it once from there and use the new shortcut.

### What gets downloaded

Everything goes into `runtime/` and `node_modules/` inside this folder, and nothing else on the computer changes. To remove the app, delete the folder.

- [Node.js](https://nodejs.org), which runs the app
- [yt-dlp](https://github.com/yt-dlp/yt-dlp), which downloads from YouTube. The app looks for a new version every week.
- [ffmpeg](https://ffmpeg.org), which makes the MP3s

Each system has its own folder in `runtime/`, so you can copy the whole folder to another computer. If that has the same system, there is nothing more to download.

### For developers

With your own Node.js 22 or newer, `npm install` and `npm start` also work. Started that way, the app runs until you press Ctrl+C. `launchers/build.sh` rebuilds `YT2MP3.exe`.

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
