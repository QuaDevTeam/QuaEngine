import type { RequestHandler } from './$types'
import { runRequestSchema } from '#lib/server/schemas.js'
import { startWorkflow } from '#lib/server/workflow.js'
import { json } from '@sveltejs/kit'

export const POST: RequestHandler = async ({ params, request }) => {
  const input = runRequestSchema.parse(await request.json().catch(() => ({})))
  const run = await startWorkflow(params.projectId, input.mode, input.chapterIndex)
  return json(run, { status: 202 })
}
