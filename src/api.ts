import { google } from 'googleapis'
import { writeFileSync, readFileSync, mkdirSync } from 'fs'
import { env } from './env'

mkdirSync('res', { recursive: true })
const TOKENS_PATH = 'res/google-oauth-token.json'

function loadTokens() {
  try {
    return JSON.parse(readFileSync(TOKENS_PATH, 'utf8'))
  } catch {
    return undefined
  }
}

function saveTokens(tokens: any) {
  writeFileSync(TOKENS_PATH, JSON.stringify(tokens, null, 2))
}

const oauth2Client = new google.auth.OAuth2(
  env.GOOGLE_OAUTH_CLIENT_ID,
  env.GOOGLE_OAUTH_CLIENT_SECRET,
  `http://localhost:${env.SERVER_PORT}`,
)

// Restore tokens on load
const savedTokens = loadTokens()
if (savedTokens) {
  oauth2Client.setCredentials(savedTokens)
}

async function ensureAuthenticate(): Promise<void> {
  if (!oauth2Client.credentials.access_token) {
    await authenticate()
  }
}

export async function authenticate(): Promise<void> {
  const url = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: [
      'https://www.googleapis.com/auth/youtube',
      'https://www.googleapis.com/auth/youtube.force-ssl',
    ],
  })
  console.log('Open this URL in your browser:', url)
  const code = await new Promise<string>(resolve => {
    const server = require('http').createServer((req: any, res: any) => {
      const url = new URL(req.url!, `http://localhost:${env.SERVER_PORT}`)
      const code = url.searchParams.get('code')
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(
        code
          ? '<h1>Authorization complete! You can close this tab.</h1>'
          : '<h1>No code received.</h1>',
      )
      server.close()
      if (code) resolve(code)
    })
    server.listen(env.SERVER_PORT)
  })
  const { tokens } = await oauth2Client.getToken(code)
  oauth2Client.setCredentials(tokens)
  saveTokens(tokens)
  console.log('Authentication complete')
}

export function setTokens(tokens: any): void {
  oauth2Client.setCredentials(tokens)
}

export function getTokens(): any {
  return oauth2Client.credentials
}

export type VideoInfo = {
  kind: 'youtube#video'
  etag: string
  id: string
  snippet: {
    publishedAt: string
    channelId: string
    title: string
    /** can be empty */
    description: string
    thumbnails: {
      default: Thumbnail
      medium: Thumbnail
      high: Thumbnail
      standard: Thumbnail
      maxres: Thumbnail
    }
    channelTitle: string
    /** e.g. '24' */
    categoryId: string
    /** e.g. 'none' */
    liveBroadcastContent: string
    /** e.g. 'en' */
    defaultLanguage: string
    localized: {
      title: string
      /** can be empty */
      description: string
    }
    // e.g. 'zh-HK'
    defaultAudioLanguage: string
  }
}

export type Thumbnail = {
  url: string
  width: number
  height: number
}

export async function getVideoInfo(args: {
  video_id: string
}): Promise<VideoInfo> {
  await ensureAuthenticate()
  const youtube = google.youtube({ version: 'v3', auth: oauth2Client })
  const res = await youtube.videos.list({
    part: ['snippet'],
    id: [args.video_id],
  })
  const video = res.data.items?.[0]
  if (!video) throw new Error(`Video ${args.video_id} not found`)
  return video as VideoInfo
}

/**
 * if the old_title doesn't match, it will throw an error to prevent mismatch
 */
export async function renameVideo(args: {
  video_id: string
  old_title: string
  new_title: string
}) {
  await ensureAuthenticate()
  const video = await getVideoInfo({ video_id: args.video_id })
  if (video.snippet.title !== args.old_title) {
    throw new Error(
      `Title mismatch: expected "${args.old_title}", got "${video.snippet.title}"`,
    )
  }
  const youtube = google.youtube({ version: 'v3', auth: oauth2Client })
  let result = await youtube.videos.update({
    part: ['snippet'],
    requestBody: {
      id: args.video_id,
      snippet: {
        title: args.new_title,
        categoryId: video.snippet.categoryId,
      },
    },
  })
  return result.data as VideoInfo
}

export async function addToPlaylist(args: {
  video_id: string
  playlist_id: string
}) {
  await ensureAuthenticate()
  const youtube = google.youtube({ version: 'v3', auth: oauth2Client })
  await youtube.playlistItems.insert({
    part: ['snippet'],
    requestBody: {
      snippet: {
        playlistId: args.playlist_id,
        resourceId: {
          videoId: args.video_id,
          kind: 'youtube#video',
        },
      },
    },
  })
}

/**
 * check if
 */
export async function addMultipleToPlaylist(args: {
  video_ids: string[]
  playlist_id: string
}) {
  for (const video_id of args.video_ids) {
    await addToPlaylist({ video_id, playlist_id: args.playlist_id })
  }
}
