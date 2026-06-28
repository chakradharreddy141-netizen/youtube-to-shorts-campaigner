# YouTube to Shorts Campaigner

An automated pipeline designed to download YouTube videos, analyze transcripts and audio using the Gemini API to identify highlights, clip them into vertical format using local media utilities, and schedule them for publication via the Zernio API.

## Core Features

- **Automated Video Downloading:** Downloads video tracks, audio tracks, and subtitles natively using `yt-dlp`.
- **Media Slicing & Reframing:** Automatically crops, joins, and reframes landscape media into vertical formats (1080x1920) optimized for Shorts/TikToks via `ffmpeg`.
- **Gemini Transcription & Selection:** Parses audio transcripts and utilizes Gemini's reasoning engine to select the most engaging hooks and viral segments.
- **Automated Social Scheduling:** Integrates with the Zernio API (`repurpose.js`) to schedule, queue, and publish video content directly.
- **Publish Status Log:** Tracks history of schedules and posts locally in `published_posts.json`.

---

## Directory Structure

```
Content_creation_zernio/
├── package.json         # Node project dependencies
├── package-lock.json    # Locked dependencies
├── repurpose.js         # Core automation script
├── published_posts.json # Local history logs
├── .env                 # API Credentials (ignored by git)
└── README.md            # System documentation
```

---

## Prerequisites

To run the media processing pipeline, make sure you have the following CLI utilities installed globally on your machine:
- [yt-dlp](https://github.com/yt-dlp/yt-dlp)
- [ffmpeg](https://ffmpeg.org/)

---

## Getting Started

### 1. Install Project Dependencies
Initialize project libraries:
```bash
npm install
```

### 2. Configure Environment Variables
Create a local `.env` file in the project root:
```env
GEMINI_API_KEY=your_gemini_key
ZERNIO_API_KEY=your_zernio_key
YOUTUBE_ACCOUNT_ID=your_youtube_account_id
```

### 3. Run Pipeline
Trigger the repurposing flow by providing a target YouTube link:
```bash
node repurpose.js --url "https://www.youtube.com/watch?v=example"
```
The script will download the video, transcribe/analyze it using Gemini, compile the highlighted clip, and upload it directly to Zernio.
