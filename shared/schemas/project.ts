import { MAX_NAME_LENGTH, nameSchema } from "./name";

export const DEFAULT_PROJECT_NAME = "Untitled project";
export const MAX_PROJECT_NAME_LENGTH = MAX_NAME_LENGTH;

export const projectNameSchema = nameSchema(DEFAULT_PROJECT_NAME);
