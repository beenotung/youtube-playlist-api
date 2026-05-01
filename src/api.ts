import { env } from './env'

const BASE_URL = 'https://www.googleapis.com/youtube/v3'

async function youtubeApi<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const url = `${BASE_URL}${path}&key=${env.YOUTUBE_API_KEY}`
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(
      `YouTube API error: ${res.status} ${res.statusText}\n${text}`,
    )
  }
  return res.json()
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
  const { video_id } = args
  const data = await youtubeApi<{ items: VideoInfo[] }>(
    `/videos?part=snippet&id=${video_id}`,
    { method: 'GET' },
  )
  const video = data.items[0]
  if (!video) throw new Error(`Video ${video_id} not found`)
  if (!video.snippet.title) {
    throw new Error(`Bad response from YouTube API, missing video title`)
  }
  if (!video.snippet.categoryId) {
    throw new Error(`Bad response from YouTube API, missing video categoryId`)
  }
  return video
}

export async function renameVideo(args: {
  video_id: string
  old_title: string
  new_title: string
}) {
  const { video_id, old_title, new_title } = args
  const video = await getVideoInfo({ video_id })
  if (video.snippet.title !== old_title) {
    throw new Error(
      `Title mismatch: expected "${old_title}", got "${video.snippet.title}"`,
    )
  }
  return await youtubeApi(`/videos?part=snippet`, {
    method: 'PUT',
    body: JSON.stringify({
      id: video_id,
      snippet: {
        title: new_title,
        categoryId: video.snippet.categoryId,
      },
    }),
  })
}

export async function addToPlaylist(args: {
  video_id: string
  playlist_id: string
}) {
  const { video_id, playlist_id } = args
  return await youtubeApi<{ items: { id: string }[] }>(
    `/playlistItems?part=snippet`,
    {
      method: 'POST',
      body: JSON.stringify({
        snippet: {
          playlistId: playlist_id,
          resourceId: {
            videoId: video_id,
            kind: 'youtube#video',
          },
        },
      }),
    },
  )
}
