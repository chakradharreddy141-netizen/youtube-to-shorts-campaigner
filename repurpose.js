import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import https from 'https';
import { URL } from 'url';
import { YoutubeTranscript } from 'youtube-transcript';
import { execSync } from 'child_process';
import { createCanvas, loadImage } from 'canvas';

// Load environment variables
dotenv.config();

const BASE_URL = 'https://zernio.com/api/v1';
const ZERNIO_API_KEY = process.env.ZERNIO_API_KEY;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

if (!ZERNIO_API_KEY) {
  console.error('Error: ZERNIO_API_KEY is not set in the .env file.');
  process.exit(1);
}

const headers = {
  'Authorization': `Bearer ${ZERNIO_API_KEY}`,
  'Content-Type': 'application/json'
};

const LOG_FILE = path.join(process.cwd(), 'published_posts.json');

// Helper to run local terminal commands synchronously
function runLocalCommand(cmd) {
  console.log(`Running: ${cmd}`);
  try {
    return execSync(cmd, { stdio: 'inherit' });
  } catch (error) {
    console.error(`Command failed: ${cmd}`);
    throw error;
  }
}

// Fetch GET helper
async function apiGet(endpoint) {
  const url = `${BASE_URL}${endpoint}`;
  const response = await fetch(url, { method: 'GET', headers });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Zernio GET ${endpoint} failed (${response.status}): ${text}`);
  }
  return response.json();
}

// Fetch POST helper
async function apiPost(endpoint, body) {
  const url = `${BASE_URL}${endpoint}`;
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Zernio POST ${endpoint} failed (${response.status}): ${text}`);
  }
  return response.json();
}

// Check key and list accounts
async function verifySetup() {
  console.log('--- Verifying Zernio & Gemini Setup ---');
  try {
    if (!GEMINI_API_KEY) {
      console.warn('Warning: GEMINI_API_KEY is not configured in .env. LLM features will not work.');
    } else {
      console.log('Gemini API key is configured.');
    }

    const accountsRes = await apiGet('/accounts');
    const accounts = Array.isArray(accountsRes) 
      ? accountsRes 
      : (accountsRes.accounts || accountsRes.data || accountsRes.items || []);

    console.log(`\nConnected Social Accounts (${accounts.length}):`);
    accounts.forEach((acc) => {
      console.log(`- [${acc.platform.toUpperCase()}] ID: ${acc.id || acc._id} (${acc.displayName || acc.name || acc.username || 'No Name'})`);
    });
    return accounts;
  } catch (error) {
    console.error('Setup verification failed:', error.message);
    throw error;
  }
}

// Scrape hashtags from best-hashtags.com for keywords
async function scrapeTrendingHashtags(keywords) {
  console.log(`\nScraping trending hashtags for keywords: ${keywords.join(', ')}...`);
  const allHashtags = [];
  
  for (const keyword of keywords) {
    try {
      const cleanKeyword = keyword.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!cleanKeyword) continue;
      
      const url = `https://best-hashtags.com/hashtag/${cleanKeyword}/`;
      const response = await fetch(url);
      if (!response.ok) continue;
      
      const html = await response.text();
      const matches = html.match(/#\w+/g);
      if (matches) {
        allHashtags.push(...matches);
      }
    } catch (e) {
      console.warn(`Failed to scrape hashtags for keyword "${keyword}":`, e.message);
    }
  }
  
  const uniqueTags = [...new Set(allHashtags)];
  console.log(`Scraped ${uniqueTags.length} unique hashtags.`);
  return uniqueTags;
}

// Curate scraped hashtags using Gemini
async function curateHashtags(scrapedHashtags, videoTitle, aspect = '16:9') {
  const isVertical = aspect === '9:16';
  if (!scrapedHashtags || scrapedHashtags.length === 0) {
    return isVertical ? ['#shorts', '#viral', '#trending'] : ['#viral', '#trending', '#video'];
  }
  
  if (!GEMINI_API_KEY) {
    return scrapedHashtags.slice(0, 5);
  }
  
  const prompt = `You are a social media optimization agent. Given a list of scraped hashtags and a YouTube ${isVertical ? 'Short' : 'video'} title, pick the top 5-6 most relevant, viral, and trending hashtags that will help this ${isVertical ? 'Short' : 'video'} perform well on the YouTube algorithm. Return ONLY a single line containing the selected hashtags separated by spaces (e.g. "${isVertical ? '#shorts #viral #tech' : '#viral #tech #marvel'}").

Title: "${videoTitle}"
Scraped Hashtags: ${scrapedHashtags.join(', ')}`;

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }]
      })
    });

    if (!response.ok) {
      return scrapedHashtags.slice(0, 5);
    }

    const resJson = await response.json();
    const resultText = resJson.candidates[0].content.parts[0].text.trim();
    const cleanTags = resultText.match(/#\w+/g);
    return cleanTags || scrapedHashtags.slice(0, 5);
  } catch (e) {
    console.warn('Failed to curate hashtags via Gemini, using first 5 fallback:', e.message);
    return scrapedHashtags.slice(0, 5);
  }
}

// Generate a clickbait thumbnail from the vertical video using canvas
async function generateClickbaitThumbnail(videoPath, clickbaitText) {
  console.log(`\nGenerating clickbait thumbnail from: ${videoPath} with text: "${clickbaitText}"`);
  const rawFrame = 'raw_frame.png';
  const crazyThumbnail = 'crazy_thumbnail.png';
  
  if (fs.existsSync(rawFrame)) fs.unlinkSync(rawFrame);
  if (fs.existsSync(crazyThumbnail)) fs.unlinkSync(crazyThumbnail);
  
  // Step 1: Extract frame at 2 seconds using ffmpeg
  runLocalCommand(`ffmpeg -y -ss 00:00:02 -i "${videoPath}" -vframes 1 "${rawFrame}"`);
  
  if (!fs.existsSync(rawFrame)) {
    throw new Error('Failed to extract frame from video for thumbnail.');
  }
  
  // Step 2: Open frame in canvas and draw clickbait overlays
  const image = await loadImage(rawFrame);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  
  // Draw the original image frame
  ctx.drawImage(image, 0, 0, image.width, image.height);
  
  // Draw a bright red border (highly clickable)
  ctx.strokeStyle = '#FF0000'; // Pure Red
  ctx.lineWidth = Math.max(8, Math.floor(image.width * 0.03)); // 3% of width
  ctx.strokeRect(0, 0, image.width, image.height);
  
  // Draw clickbait text overlay
  if (clickbaitText) {
    const textStr = clickbaitText.toUpperCase();
    const fontSize = Math.floor(image.width * 0.11); // 11% of width
    ctx.font = `bold ${fontSize}px "Arial Black", "Impact", "Arial", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    
    // Position text in lower third
    const x = image.width / 2;
    const y = image.height * 0.75;
    
    // Thick black shadow outline
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = Math.max(5, Math.floor(fontSize * 0.22));
    ctx.strokeText(textStr, x, y);
    
    // Neon Yellow/Gold text fill
    ctx.fillStyle = '#FFFF00'; 
    ctx.fillText(textStr, x, y);
  }
  
  // Save thumbnail
  const out = fs.createWriteStream(crazyThumbnail);
  const stream = canvas.createPNGStream();
  stream.pipe(out);
  
  await new Promise((resolve, reject) => {
    out.on('finish', resolve);
    out.on('error', reject);
  });
  
  // Clean raw frame
  if (fs.existsSync(rawFrame)) fs.unlinkSync(rawFrame);
  
  console.log(`Successfully generated clickbait thumbnail: ${crazyThumbnail}`);
  return crazyThumbnail;
}

// Call Gemini API to analyze content and identify highlights
async function analyzeTranscript(transcriptText, videoTitle, aspect = '16:9') {
  if (!GEMINI_API_KEY) {
    throw new Error('Gemini API key is required to analyze transcripts.');
  }

  const isVertical = aspect === '9:16';
  const prompt = `You are a social media expert. Analyze this YouTube transcript and:
1. Choose the absolute best 30-40 second window (specified as start_time like "00:00:10" and end_time like "00:00:40") that represents a highly engaging, self-contained highlight to turn into a YouTube ${isVertical ? 'Short' : 'Video'}.
2. Write an extremely engaging title for the YouTube ${isVertical ? 'Short (maximum 100 characters, including relevant hashtags like #shorts)' : 'Video (maximum 100 characters, do NOT include #shorts)'}.
3. Write a compelling description/tags for the YouTube ${isVertical ? 'Short' : 'Video'}.
4. Extract 3 single-word keywords representing the main subjects of the video to find trending hashtags.
5. Generate a high-impact, 1-2 word clickbait overlay phrase (e.g. "MIND BLOWN", "UNREAL", "OMG", "SECRET") for the thumbnail. Choose wisely based on the video context to make it viral.

Respond ONLY with a valid JSON object in this format (do not include any markdown format tags like \`\`\`json, just return raw JSON):
{
  "start_time": "00:01:15",
  "end_time": "00:01:45",
  "title": "${isVertical ? 'Optimized Short Title #shorts' : 'Optimized Video Title'}",
  "description": "${isVertical ? 'Short description here' : 'Video description here'}",
  "keywords": ["ai", "future", "chatgpt"],
  "thumbnail_text": "MIND BLOWN"
}

Video Title: ${videoTitle}
Transcript: ${transcriptText.substring(0, 10000)}`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }]
    })
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Gemini API call failed (${response.status}): ${text}`);
  }

  const resJson = await response.json();
  let text = resJson.candidates[0].content.parts[0].text.trim();
  
  // Clean markdown JSON wrapper if present
  text = text.replace(/^```json/i, '').replace(/```$/s, '').trim();
  
  try {
    return JSON.parse(text);
  } catch (e) {
    console.error('Failed to parse Gemini response as JSON. Raw response:', text);
    throw new Error('Invalid JSON returned by Gemini API');
  }
}

// Log post details to published_posts.json
function logPublishedPost(entry) {
  let log = [];
  if (fs.existsSync(LOG_FILE)) {
    try {
      log = JSON.parse(fs.readFileSync(LOG_FILE, 'utf8'));
    } catch (e) {
      console.warn('Failed to parse existing log file, initializing fresh log:', e.message);
    }
  }

  log.push({
    youtubeUrl: entry.youtubeUrl,
    title: entry.title,
    platform: entry.platform,
    publishedAt: new Date().toISOString(),
    publicUrl: entry.publicUrl || 'Scheduled/Published via API',
    postId: entry.postId
  });

  fs.writeFileSync(LOG_FILE, JSON.stringify(log, null, 2), 'utf8');
  console.log(`Logged published post details to ${LOG_FILE}`);
}

// Upload file to Zernio using robust streams via https module
async function uploadMediaToZernio(filePath) {
  console.log(`\nUploading local file to Zernio: ${filePath}`);
  const filename = path.basename(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = ext === '.png' ? 'image/png' : 'video/mp4';
  
  // Step 1: Request presigned URL
  const presignRes = await apiPost('/media/presign', {
    filename,
    contentType
  });
  
  const { uploadUrl, publicUrl } = presignRes;
  console.log(`Obtained presigned upload URL. Direct public URL will be: ${publicUrl}`);
  
  // Step 2: PUT binary data to uploadUrl using https request streams to prevent fetch timeout issues
  await new Promise((resolve, reject) => {
    const fileStream = fs.createReadStream(filePath);
    const stats = fs.statSync(filePath);
    const parsedUrl = new URL(uploadUrl);
    
    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || 443,
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'Content-Length': stats.size
      }
    };
    
    const req = https.request(options, (res) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        resolve();
      } else {
        reject(new Error(`Upload failed with status code ${res.statusCode}`));
      }
    });
    
    req.on('error', (err) => {
      reject(err);
    });
    
    fileStream.pipe(req);
  });
  
  console.log('File successfully uploaded to Zernio storage.');
  return publicUrl;
}

// Main pipeline function
async function runPipeline(youtubeUrl, manualStart = null, manualDuration = 30, aspect = '16:9') {
  const isVertical = aspect === '9:16';
  console.log(`\n=================== Repurposing YouTube Video (${isVertical ? 'YouTube Shorts' : 'Horizontal Video'}) ===================`);
  console.log(`Source URL: ${youtubeUrl}`);
  console.log(`Aspect Ratio: ${aspect}\n`);

  // Step 1: Verify keys and fetch accounts
  const accounts = await verifySetup();
  
  // Find YouTube account
  const youtubeAccount = process.env.YOUTUBE_ACCOUNT_ID 
    ? accounts.find((a) => (a.id || a._id) === process.env.YOUTUBE_ACCOUNT_ID)
    : accounts.find((a) => a.platform === 'youtube');
    
  if (!youtubeAccount) {
    throw new Error('Error: No connected YouTube account was found in Zernio. Connect a YouTube account first.');
  }
  
  console.log(`\nSelected YouTube Channel: ${youtubeAccount.displayName || youtubeAccount.name || youtubeAccount.username} (ID: ${youtubeAccount.id || youtubeAccount._id})`);

  // Step 2: Download Transcript
  console.log('\nStep 2: Retrieving video transcript...');
  let transcriptText = '';
  try {
    const transcriptObj = await YoutubeTranscript.fetchTranscript(youtubeUrl);
    transcriptText = transcriptObj.map((t) => t.text).join(' ');
  } catch (error) {
    console.warn('Warning: Could not fetch transcript via youtube-transcript library. Using video title/info.');
    transcriptText = 'No transcript available for this video.';
  }

  // Get Video Title using yt-dlp metadata
  let videoTitle = 'Repurposed YouTube Video';
  try {
    const titleOut = execSync(`yt-dlp --get-title "${youtubeUrl}"`, { encoding: 'utf8' }).trim();
    if (titleOut) videoTitle = titleOut;
  } catch (e) {
    console.warn('Could not retrieve video title using yt-dlp. Defaulting to placeholder.');
  }
  
  console.log(`Video Title: "${videoTitle}"`);

  // Step 3: LLM Analysis (Gemini)
  let clipStart = '00:00:10';
  let clipDuration = 30;
  let shortTitle = isVertical ? `${videoTitle.substring(0, 80)} #shorts` : videoTitle.substring(0, 90);
  let shortDescription = `Repurposed ${isVertical ? 'Short' : 'Video'} from: ${youtubeUrl}`;
  let keywords = ['video', 'trending'];
  let thumbnailText = 'WOW';

  if (manualStart) {
    clipStart = manualStart;
    clipDuration = manualDuration;
    console.log(`Using manual clipping values: Start: ${clipStart}, Duration: ${clipDuration}s`);
  } else if (GEMINI_API_KEY) {
    console.log(`\nStep 3: Analyzing video transcript with Gemini for optimal ${isVertical ? 'Shorts' : 'Video'} clipping & virality elements...`);
    try {
      const analysis = await analyzeTranscript(transcriptText, videoTitle, aspect);
      clipStart = analysis.start_time;
      shortTitle = analysis.title;
      shortDescription = analysis.description;
      keywords = analysis.keywords || ['video', 'trending'];
      thumbnailText = analysis.thumbnail_text || 'WOW';
      
      // Calculate duration in seconds
      const parts = clipStart.split(':').map(Number);
      const endParts = analysis.end_time.split(':').map(Number);
      const startSec = (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
      const endSec = (endParts[0] || 0) * 3600 + (endParts[1] || 0) * 60 + (endParts[2] || 0);
      clipDuration = Math.max(15, Math.min(60, endSec - startSec));
      
      console.log(`\nGemini Selected Highlight:`);
      console.log(`- Time Window: ${clipStart} to ${analysis.end_time} (${clipDuration} seconds)`);
      console.log(`- Clickbait Overlay Text: "${thumbnailText}"`);
    } catch (e) {
      console.warn('Gemini analysis failed. Falling back to default values:', e.message);
    }
  } else {
    console.log('\nGemini key not configured. Using defaults.');
  }

  // Step 3.5: Scrape and Curate Trending Hashtags
  let curatedTagsText = '';
  try {
    const scrapedHashtags = await scrapeTrendingHashtags(keywords);
    const curatedTagsList = await curateHashtags(scrapedHashtags, shortTitle, aspect);
    curatedTagsText = curatedTagsList.join(' ');
    console.log(`Curated Viral Hashtags: ${curatedTagsText}`);
    
    // Append tags to title and description
    shortTitle = `${shortTitle.split('#')[0].trim()} ${curatedTagsList.slice(0, 2).join(' ')}`;
    shortDescription = `${shortDescription}\n\n${curatedTagsText}`;
  } catch (e) {
    console.warn('Hashtag scraping/curation failed:', e.message);
  }

  // Step 4: Download the Video Clip
  console.log('\nStep 4: Downloading selected video clip via yt-dlp...');
  const tempClip = 'temp_clip.mp4';
  const outputVideo = isVertical ? 'short_9_16.mp4' : 'repurposed_16_9.mp4';

  const endSecs = (clipStart.split(':').map(Number).reduce((acc, t) => acc * 60 + t, 0)) + clipDuration;
  const hours = Math.floor(endSecs / 3600).toString().padStart(2, '0');
  const minutes = Math.floor((endSecs % 3600) / 60).toString().padStart(2, '0');
  const seconds = (endSecs % 60).toString().padStart(2, '0');
  const clipEnd = `${hours}:${minutes}:${seconds}`;

  if (fs.existsSync(tempClip)) fs.unlinkSync(tempClip);
  if (fs.existsSync(outputVideo)) fs.unlinkSync(outputVideo);

  try {
    runLocalCommand(`yt-dlp -f "bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best" --merge-output-format mp4 --download-sections "*${clipStart}-${clipEnd}" "${youtubeUrl}" -o "${tempClip}"`);
  } catch (error) {
    console.warn('yt-dlp section download failed. Attempting full download and manual cut...');
    const fullTemp = 'temp_full.mp4';
    if (fs.existsSync(fullTemp)) fs.unlinkSync(fullTemp);
    
    runLocalCommand(`yt-dlp -f "bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best" --merge-output-format mp4 "${youtubeUrl}" -o "${fullTemp}"`);
    runLocalCommand(`ffmpeg -y -ss ${clipStart} -t ${clipDuration} -i "${fullTemp}" -c copy "${tempClip}"`);
    if (fs.existsSync(fullTemp)) fs.unlinkSync(fullTemp);
  }

  if (!fs.existsSync(tempClip)) {
    throw new Error('Failed to create temporary video clip.');
  }

  // Step 5: Convert and Crop if needed
  if (isVertical) {
    console.log('\nStep 5: Converting video to 9:16 vertical crop...');
    runLocalCommand(`ffmpeg -y -i "${tempClip}" -vf "crop=ih*9/16:ih" -c:v libx264 -crf 18 -c:a aac -b:a 192k "${outputVideo}"`);
  } else {
    console.log('\nStep 5: Re-encoding video for maximum 16:9 quality (scaled to max 1080p)...');
    runLocalCommand(`ffmpeg -y -i "${tempClip}" -vf "scale='min(1920,iw)':-2" -c:v libx264 -crf 18 -c:a aac -b:a 192k "${outputVideo}"`);
  }

  if (!fs.existsSync(outputVideo)) {
    throw new Error(`Failed to generate ${aspect} video.`);
  }

  // Clean temp clip
  if (fs.existsSync(tempClip)) fs.unlinkSync(tempClip);

  // Step 5.5: Generate Custom Clickbait Thumbnail
  let crazyThumbnail = null;
  try {
    crazyThumbnail = await generateClickbaitThumbnail(outputVideo, thumbnailText);
  } catch (e) {
    console.warn('Thumbnail generation failed, posting without custom thumbnail:', e.message);
  }

  // Step 6: Upload video and thumbnail to Zernio
  const videoUrl = await uploadMediaToZernio(outputVideo);
  if (fs.existsSync(outputVideo)) fs.unlinkSync(outputVideo);

  let thumbnailUrl = null;
  if (crazyThumbnail) {
    thumbnailUrl = await uploadMediaToZernio(crazyThumbnail);
    if (fs.existsSync(crazyThumbnail)) fs.unlinkSync(crazyThumbnail);
  }
  
  // Step 7: Post/Schedule to YouTube
  console.log(`\nStep 7: Publishing to YouTube ${isVertical ? 'Shorts' : 'Standard Video'} with Thumbnail and Viral Description via Zernio...`);
  
  const mediaItems = [
    { 
      type: 'video', 
      url: videoUrl,
      ...(thumbnailUrl ? { thumbnail: thumbnailUrl } : {})
    }
  ];

  const postRes = await apiPost('/posts', {
    content: shortDescription,
    mediaItems,
    platforms: [
      {
        platform: 'youtube',
        accountId: youtubeAccount.id || youtubeAccount._id,
        platformSpecificData: {
          title: shortTitle.substring(0, 100), // Max 100 chars
          visibility: 'public',
          ...(thumbnailUrl ? { thumbnailUrl: thumbnailUrl } : {})
        }
      }
    ],
    publishNow: true
  });

  console.log('\n🎉 Success! Post submission completed.');
  console.log(`Post ID: ${postRes.id || 'N/A'}`);

  // Log the results
  logPublishedPost({
    youtubeUrl,
    title: videoTitle,
    platform: 'youtube',
    publicUrl: videoUrl,
    postId: postRes.id || 'submitted'
  });

  console.log('\n=================== Repurposing Completed ===================');
}

// Process CLI Arguments
const args = process.argv.slice(2);

if (args.includes('--verify-only')) {
  verifySetup()
    .then(() => {
      console.log('Verification successful.');
    })
    .catch(() => process.exit(1));
} else {
  const url = args.find((arg) => arg.startsWith('http://') || arg.startsWith('https://'));
  if (!url) {
    console.log('Usage:');
    console.log('  node repurpose.js <youtube-video-url> [options]');
    console.log('Options:');
    console.log('  --start=HH:MM:SS      Manual crop start time');
    console.log('  --duration=seconds     Duration of clip (seconds)');
    console.log('  --aspect=16:9|9:16     Target aspect ratio (default: 16:9)');
    console.log('  --verify-only          Verify account & API setup only');
    process.exit(1);
  }

  let manualStart = null;
  let manualDuration = 30;
  let aspect = '16:9';
  
  const startArg = args.find((arg) => arg.startsWith('--start='));
  if (startArg) {
    manualStart = startArg.split('=')[1];
  }
  const durArg = args.find((arg) => arg.startsWith('--duration='));
  if (durArg) {
    manualDuration = parseInt(durArg.split('=')[1], 10);
  }
  const aspectArg = args.find((arg) => arg.startsWith('--aspect='));
  if (aspectArg) {
    aspect = aspectArg.split('=')[1];
    if (aspect !== '16:9' && aspect !== '9:16') {
      console.error('Error: Invalid aspect ratio. Use 16:9 or 9:16.');
      process.exit(1);
    }
  }

  runPipeline(url, manualStart, manualDuration, aspect)
    .catch((error) => {
      console.error('\nPipeline execution failed:', error.message);
      process.exit(1);
    });
}
