import { nameSchema } from "./name";

export const DEFAULT_FOLDER_NAME = "Untitled folder";

export const folderNameSchema = nameSchema(DEFAULT_FOLDER_NAME);

export const MAX_FOLDER_DEPTH = 3;
