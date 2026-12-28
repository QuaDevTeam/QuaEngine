import type { PageServerLoad } from './$types'
import { readProjectDraft } from '#lib/server/project-draft.js'
import { listArtifacts, listProjects, listTrashedProjects, readConfig, readEvents, toPublicConfig } from '#lib/server/store.js'

export const load: PageServerLoad = async () => {
  const projects = await listProjects()
  const selectedProject = projects[0]
  return {
    embedded: process.env.NOVEL_WRITER_EMBEDDED === '1',
    projectDraft: process.env.NOVEL_WRITER_EMBEDDED === '1' ? await readProjectDraft() : undefined,
    config: toPublicConfig(await readConfig()),
    projects,
    trashedProjects: await listTrashedProjects(),
    selectedProjectDetail: selectedProject
      ? {
          project: selectedProject,
          artifacts: await listArtifacts(selectedProject.id),
          events: await readEvents(selectedProject.id),
        }
      : undefined,
  }
}
