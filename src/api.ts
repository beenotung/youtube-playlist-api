import { google } from 'googleapis'
import { writeFileSync, readFileSync, mkdirSync, createReadStream } from 'fs'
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

const oauth2Client = new google.auth.OAuth2({
  clientId: env.GOOGLE_OAUTH_CLIENT_ID,
  clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
  redirectUri: `http://localhost:${env.SERVER_PORT}`,
})

// Restore tokens on load
const savedTokens = loadTokens()
if (savedTokens) {
  oauth2Client.setCredentials(savedTokens)
}

async function ensureAuthenticate(): Promise<void> {
  const credentials = oauth2Client.credentials
  const isExpired = credentials.expiry_date && credentials.expiry_date < Date.now()
  if (!credentials.access_token || isExpired) {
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
  /**
   * - if present, will skip adding the video if it already exists, and it will be updated in-place
   * - if 'skip', will add the video unconditionally
   */
  playlist_items: PlaylistItem[] | 'skip'
}): Promise<{
  added_item: PlaylistItem
  status: 'existing' | 'newly_added'
}> {
  let playlist_items = args.playlist_items
  if (playlist_items !== 'skip') {
    let existing_item = playlist_items.find(
      item => item.snippet.resourceId.videoId === args.video_id,
    )
    if (existing_item) {
      return {
        added_item: existing_item,
        status: 'existing',
      }
    }
  }

  await ensureAuthenticate()
  const youtube = google.youtube({ version: 'v3', auth: oauth2Client })

  let result = await youtube.playlistItems.insert({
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

  if (playlist_items !== 'skip') {
    playlist_items.push(result.data as PlaylistItem)
  }

  return {
    added_item: result.data as PlaylistItem,
    status: 'newly_added',
  }
}

export type PlaylistItem = {
  kind: 'youtube#playlistItem'
  etag: string
  id: string
  snippet: {
    publishedAt: string
    channelId: string
    title: string
    description: string
    thumbnails: {
      default: Thumbnail
      medium: Thumbnail
      high: Thumbnail
      standard: Thumbnail
      maxres: Thumbnail
    }
    channelTitle: string
    playlistId: string
    position: number
    resourceId: {
      kind: string
      videoId: string
    }
  }
}

export async function getPlaylistItems(args: {
  playlist_id: string
}): Promise<PlaylistItem[]> {
  const all_items: PlaylistItem[] = []
  for await (const batch_items of streamPlaylistItems(args)) {
    all_items.push(...batch_items)
  }
  return all_items
}

export async function* streamPlaylistItems(args: {
  playlist_id: string
}): AsyncGenerator<PlaylistItem[]> {
  await ensureAuthenticate()
  const youtube = google.youtube({ version: 'v3', auth: oauth2Client })
  let nextPageToken: string | undefined

  do {
    const res = await youtube.playlistItems.list({
      part: ['snippet'],
      playlistId: args.playlist_id,
      maxResults: 50,
      pageToken: nextPageToken,
    })
    if (res.data.items?.length) {
      yield res.data.items as PlaylistItem[]
    }
    nextPageToken = res.data.nextPageToken ?? undefined
  } while (nextPageToken)
}

export type UploadVideoResponse = VideoInfo & {
  status: {
    /** e.g. 'uploaded' */
    uploadStatus: string
    /** e.g. 'unlisted' */
    privacyStatus: string
    /** e.g. 'youtube' */
    license: string
    embeddable: boolean
    publicStatsViewable: boolean
  }
}

export async function uploadVideo(args: {
  filePath: string
  title: string
  description: string
  privacyStatus: 'public' | 'unlisted' | 'private'
  selfDeclaredMadeForKids: boolean
}): Promise<UploadVideoResponse> {
  await ensureAuthenticate()
  const youtube = google.youtube({ version: 'v3', auth: oauth2Client })
  const stream = createReadStream(args.filePath)

  const res = await youtube.videos.insert({
    part: ['snippet', 'status'],
    requestBody: {
      snippet: {
        title: args.title,
        description: args.description,
      },
      status: {
        privacyStatus: args.privacyStatus,
        selfDeclaredMadeForKids: args.selfDeclaredMadeForKids,
      },
    },
    media: {
      mimeType: 'video/*',
      body: stream,
    },
  })

  return res.data as UploadVideoResponse
}

export async function publishVideo(args: {
  video_id: string
  privacyStatus: 'public' | 'unlisted' | 'private'
  selfDeclaredMadeForKids: boolean
}): Promise<VideoInfo> {
  await ensureAuthenticate()
  const youtube = google.youtube({ version: 'v3', auth: oauth2Client })
  let result = await youtube.videos.update({
    part: ['status'],
    requestBody: {
      id: args.video_id,
      status: {
        privacyStatus: args.privacyStatus,
        selfDeclaredMadeForKids: args.selfDeclaredMadeForKids,
      },
    },
  })
  return result.data as VideoInfo
}
