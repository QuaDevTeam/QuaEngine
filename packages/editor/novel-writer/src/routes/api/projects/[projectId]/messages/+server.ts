import type { RequestHandler } from './$types'
import { messageRequestSchema } from '#lib/server/schemas.js'
import { appendUserMessage } from '#lib/server/workflow.js'
import { json } from '@sveltejs/kit'

export const POST: RequestHandler = async ({ params, request }) => {
  const input = messageRequestSchema.parse(await request.json())
  const result = await appendUserMessage(params.projectId, input.content)
  return json({ ok: true, ...result })
}
