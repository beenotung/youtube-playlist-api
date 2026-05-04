import { createReadStream } from 'fs'
import { getYoutube } from './oauth'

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
  status?: {
    uploadStatus: string
    privacyStatus: string
    license: string
    embeddable: boolean
    publicStatsViewable: boolean
    selfDeclaredMadeForKids: boolean
    madeForKids: boolean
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
  const youtube = await getYoutube()
  const res = await youtube.videos.list({
    part: ['snippet', 'status'],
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
}): Promise<VideoInfo> {
  const video = await getVideoInfo({ video_id: args.video_id })
  if (video.snippet.title !== args.old_title) {
    throw new Error(
      `Title mismatch: expected "${args.old_title}", got "${video.snippet.title}"`,
    )
  }
  return await updateVideoInfo({
    video_id: args.video_id,
    title: args.new_title,
    description: video.snippet.description,
    categoryId: video.snippet.categoryId,
  })
}

export async function updateVideoInfo(args: {
  video_id: string
  title: string
  description: string
  categoryId: string
}): Promise<VideoInfo> {
  let youtube = await getYoutube()
  let result = await youtube.videos.update({
    part: ['snippet'],
    requestBody: {
      id: args.video_id,
      snippet: {
        title: args.title,
        description: args.description,
        categoryId: args.categoryId,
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

  const youtube = await getYoutube()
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
  const youtube = await getYoutube()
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

export async function getMyUploadPlaylistId(): Promise<string> {
  const youtube = await getYoutube()
  const channelRes = await youtube.channels.list({
    part: ['contentDetails'],
    mine: true,
  })
  const uploadPlaylistId =
    channelRes.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads
  if (!uploadPlaylistId) {
    throw new Error('Upload playlist not found')
  }
  return uploadPlaylistId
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
  file: string
  title: string
  description: string
  privacyStatus: 'public' | 'unlisted' | 'private'
  selfDeclaredMadeForKids: boolean
}): Promise<UploadVideoResponse> {
  const youtube = await getYoutube()
  const stream = createReadStream(args.file)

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
  const youtube = await getYoutube()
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
