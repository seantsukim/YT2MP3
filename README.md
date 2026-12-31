# YT2MP3

Paste a YouTube video or playlist link, pick a quality, get MP3 files. Each file has the video's thumbnail as cover art and the uploading channel as the artist.

## Run it

You need [Node.js 22 or newer](https://nodejs.org). Nothing else has to be installed on the computer.

Double-click the file for your system:

| System | File |
| --- | --- |
| Windows | `Start on Windows.bat` |
| macOS | `Start on Mac.command` (if macOS blocks it, allow it under System Settings → Privacy & Security) |
| Linux | `start-linux.sh` |

It downloads what the app needs the first time, starts it, and opens it in your browser. Close the browser page, or the launcher's window, and the app stops. If a ZIP is still saving, it finishes first.

For a desktop icon on Windows, right-click the file and choose **Send to → Desktop (create shortcut)**. On a Mac, right-click it, choose **Make Alias**, and drag the alias to the desktop. Don't move the file itself.

### From a terminal

```bash
npm install
```

```bash
npm start
```

Then open http://localhost:3000. Started this way, it runs until you press Ctrl+C.

`npm install` downloads two tools into this folder: [yt-dlp](https://github.com/yt-dlp/yt-dlp) (into `vendor/`, checksum verified) and ffmpeg (into `node_modules/`). They match your operating system, so run `npm install` again rather than copying the folder's contents to a different kind of computer.

## Good to know

- **Quality** is the MP3 bitrate, 64 to 320 kbps. YouTube's own audio is around 130–160 kbps, so going above 192 makes bigger files, not better sound.
- **A video link that is also part of a playlist** gives you the video. A link under the title switches to the whole playlist.
- **Playlists** arrive as one ZIP. You can untick videos first, save files one by one, and retry any that failed. The limit is 500 videos.
- **Files on the server** are deleted an hour after a job finishes, and whenever the app starts or stops.
- **Being polite to YouTube:** at most two downloads at once, a pause between requests, back-off on errors, and repeated lookups are answered from memory for 10 minutes.

## When something fails

- **"YouTube changed something"**: this happens every few weeks or months. Run `npm run update-ytdlp`.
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
