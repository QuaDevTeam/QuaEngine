import type { RequestHandler } from './$types'
import { createProjectSchema } from '#lib/server/schemas.js'
import { createProject, listProjects } from '#lib/server/store.js'
import { json } from '@sveltejs/kit'

export const GET: RequestHandler = async () => {
  return json({ projects: await listProjects() })
}

export const POST: RequestHandler = async ({ request }) => {
  const input = createProjectSchema.parse(await request.json())
  const project = await createProject(input)
  return json({ project }, { status: 201 })
}
