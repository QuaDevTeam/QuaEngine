import type { RequestHandler } from './$types'
import { SandboxProvider } from '#lib/server/sandbox.js'
import { sandboxExecRequestSchema } from '#lib/server/schemas.js'
import { readProject } from '#lib/server/store.js'
import { json } from '@sveltejs/kit'

export const POST: RequestHandler = async ({ params, request }) => {
  const input = sandboxExecRequestSchema.parse(await request.json())
  const project = await readProject(params.projectId)
  const result = await new SandboxProvider().exec(project, input)
  return json(result)
}
