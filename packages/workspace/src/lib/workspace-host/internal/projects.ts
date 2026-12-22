import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import {
  createProject,
  type ProjectChange,
  projectDetails,
  updateProject,
} from "../../chat/projects";

/** The projects main makes and changes, and one project whole as it reads it. */
export const projects = {
  /** Makes a project, or answers the one already called that (`createProject`). */
  createProject: base
    .input(type<Parameters<typeof createProject>[0]>())
    .handler(({ input }) => createProject(input)),
  /** One project with its instructions file, or nothing for an id no project has (`projectDetails`). */
  projectDetails: base
    .input(type<{ projectId: string }>())
    .handler(({ input }) => projectDetails(input.projectId)),
  updateProject: base
    .input(type<{ change: ProjectChange; projectId: string }>())
    .handler(({ input }) => updateProject(input.projectId, input.change)),
};
