import { startTimer, Timer } from '@beenotung/tslib/timer'
import {
  addToPlaylist,
  getVideoInfo,
  PlaylistItem,
  publishVideo,
  renameVideo,
  updateVideoInfo,
  uploadVideo,
  UploadVideoResponse,
  VideoInfo,
} from './api'
import { join } from 'path'
import { readFileSync, writeFileSync } from 'fs'
import { extract_lines } from '@beenotung/tslib/string'

export function scanUploadItems(args: {
  dir: string
  /** e.g. 'list-name.txt' */
  name_list?: string
  /** e.g. 'list-title.txt' */
  title_list?: string
  /** File extension to append, default '.mp4' */
  ext?: string
}) {
  let { dir, ext = '.mp4' } = args

  function loadList(filename: string) {
    let file = join(dir, filename)
    let text = readFileSync(file, 'utf8')
    return extract_lines(text)
  }

  let name_list = loadList(args.name_list || 'list-name.txt')
  let title_list = loadList(args.title_list || 'list-title.txt')

  if (name_list.length !== title_list.length) {
    throw new Error('name_list and title_list must have the same length')
  }

  let items: UploadVideoItem[] = []

  for (let i = 0; i < name_list.length; i++) {
    let name = name_list[i]
    let title = title_list[i]
    let file = join(dir, name + ext)
    items.push({ file, title, description: '' })
  }

  return items
}

export type UploadVideoItem = {
  file: string
  title: string
  description: string
}

export async function batchUploadAndPublish(args: {
  playlist_id: string
  playlist_items: PlaylistItem[] | 'skip'
  upload_items: UploadVideoItem[]
  privacyStatus: 'public' | 'unlisted' | 'private'
  selfDeclaredMadeForKids: boolean
  timer?: Timer
  on_progress?: (args: {
    item: UploadVideoItem
    upload_result: UploadVideoResponse
    index: number
    total: number
  }) => Promise<void>
}) {
  let {
    playlist_id,
    upload_items,
    playlist_items,
    privacyStatus,
    selfDeclaredMadeForKids,
    timer,
    on_progress,
  } = args

  if (timer) {
    timer.next('upload and publish videos')
  } else {
    timer = startTimer('upload and publish videos')
  }

  timer.setEstimateProgress(upload_items.length)
  for (let i = 0; i < upload_items.length; i++) {
    let item = upload_items[i]
    let upload_result = await uploadVideo({
      file: item.file,
      title: item.title,
      description: item.description,
      privacyStatus,
      selfDeclaredMadeForKids,
    })
    let video_id = upload_result.id
    await addToPlaylist({
      playlist_id,
      video_id,
      playlist_items,
    })
    await publishVideo({
      video_id,
      privacyStatus,
      selfDeclaredMadeForKids,
    })
    timer.tick()
    if (on_progress) {
      await on_progress({
        item,
        upload_result,
        index: i,
        total: upload_items.length,
      })
    }
  }

  if (!args.timer) {
    timer.end()
  }
}

export type PublishItem = {
  video_id: string
  title: string
  description: string
}

/**
 * similar to batchUploadAndPublish, but for videos that are already uploaded (e.g. in the Studio Web UI manually (to save API quota))
 */
export async function batchPublish(args: {
  playlist_id: string
  playlist_items: PlaylistItem[] | 'skip'
  publish_items: PublishItem[]
  privacyStatus: 'public' | 'unlisted' | 'private'
  selfDeclaredMadeForKids: boolean
  timer?: Timer
  on_progress?: (args: {
    video_info: VideoInfo
    index: number
    total: number
  }) => Promise<void>
}) {
  let {
    playlist_id,
    publish_items,
    playlist_items,
    privacyStatus,
    selfDeclaredMadeForKids,
    timer,
    on_progress,
  } = args

  if (timer) {
    timer.next('publish uploaded videos')
  } else {
    timer = startTimer('publish uploaded videos')
  }

  timer.setEstimateProgress(publish_items.length)
  for (let i = 0; i < publish_items.length; i++) {
    let item = publish_items[i]
    let video_id = item.video_id
    let video_info = await getVideoInfo({ video_id })
    await updateVideoInfo({
      video_id,
      title: item.title,
      description: item.description,
      categoryId: video_info.snippet.categoryId,
    })
    await addToPlaylist({
      playlist_id,
      video_id,
      playlist_items,
    })
    await publishVideo({
      video_id,
      privacyStatus,
      selfDeclaredMadeForKids,
    })
    timer.tick()
    if (on_progress) {
      await on_progress({
        video_info,
        index: i,
        total: publish_items.length,
      })
    }
  }

  if (!args.timer) {
    timer.end()
  }
}

export type RenameItem = {
  video_id: string
  old_title: string
  new_title: string
}

export async function scanRenameItems(args: {
  dir: string
  old_list: string
  new_list: string
  playlist_items: PlaylistItem[]
}) {
  let { dir, playlist_items } = args

  function loadList(filename: string) {
    let file = join(dir, filename)
    let text = readFileSync(file, 'utf8')
    return extract_lines(text).map(line => {
      if (line.endsWith('.mp4')) {
        return line.slice(0, -4)
      }
      if (line.endsWith('.mkv')) {
        return line.slice(0, -4)
      }
      return line
    })
  }

  let old_list = loadList(args.old_list)
  let new_list = loadList(args.new_list)

  if (old_list.length !== new_list.length) {
    throw new Error('old_list and new_list must have the same length')
  }

  let to_rename_items: RenameItem[] = []
  let not_found_items: Omit<RenameItem, 'video_id'>[] = []

  for (let i = 0; i < old_list.length; i++) {
    let old_title = old_list[i]
    let new_title = new_list[i]
    let video = playlist_items.find(item => item.snippet.title === old_title)
    if (video) {
      to_rename_items.push({
        video_id: video.snippet.resourceId.videoId,
        old_title,
        new_title,
      })
    } else {
      not_found_items.push({ old_title, new_title })
    }
  }

  return { to_rename_items, not_found_items }
}

export async function batchRename(args: {
  rename_list: RenameItem[]
  timer?: Timer
}) {
  let { rename_list, timer } = args

  if (timer) {
    timer.next('rename videos')
  } else {
    timer = startTimer('rename videos')
  }
  timer.setEstimateProgress(rename_list.length)

  for (let item of rename_list) {
    await renameVideo(item)
    timer.tick()
  }

  if (!args.timer) {
    timer.end()
  }
}
