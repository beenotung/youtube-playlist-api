import { startTimer, Timer } from '@beenotung/tslib/timer'
import {
  addToPlaylist,
  PlaylistItem,
  publishVideo,
  renameVideo,
  uploadVideo,
  UploadVideoResponse,
} from './api'
import { join } from 'path'
import { readFileSync } from 'fs'
import { extract_lines } from '@beenotung/tslib/string'

export function scanUploadItems(args: {
  dir: string
  /** e.g. 'list-name.txt' */
  name_list?: string
  /** e.g. 'list-title.txt' */
  title_list?: string
}) {
  let { dir } = args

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
    let file = join(dir, name + '.mp4')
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
    timer.next('upload videos')
  } else {
    timer = startTimer('upload videos')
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
