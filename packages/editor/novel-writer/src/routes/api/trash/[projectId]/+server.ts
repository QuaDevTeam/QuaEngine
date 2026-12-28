import type { RequestHandler } from './$types'
import { deleteTrashedProject } from '#lib/server/store.js'
import { json } from '@sveltejs/kit'

export const DELETE: RequestHandler = async ({ params }) => {
  await deleteTrashedProject(params.projectId)
  return json({ deleted: true })
}
