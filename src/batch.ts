import { startTimer, Timer } from '@beenotung/tslib/timer'
import {
  addToPlaylist,
  PlaylistItem,
  publishVideo,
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
