const ID = /^[A-Za-z0-9_-]{1,64}$/;
const DERIVED_NAME = /^[a-z0-9][a-z0-9_-]{0,63}\.[a-z0-9]{1,8}$/;
const EXTENSION = /^[a-z0-9]{1,8}$/;

function id(value: string, what: string) {
  if (!ID.test(value))
    throw new Error(`Invalid ${what} for a storage key: ${JSON.stringify(value)}`);
  return value;
}

export function fileExtension(fileName: string) {
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0) return "bin";
  const ext = fileName.slice(dot + 1).toLowerCase();
  return EXTENSION.test(ext) ? ext : "bin";
}

export function userPrefix(userId: string) {
  return `u/${id(userId, "user id")}/`;
}

export function projectPrefix(userId: string, projectId: string) {
  return `${userPrefix(userId)}p/${id(projectId, "project id")}/`;
}

export function assetPrefix(userId: string, projectId: string, assetId: string) {
  return `${projectPrefix(userId, projectId)}assets/${id(assetId, "asset id")}/`;
}

export function assetSourceKey(
  userId: string,
  projectId: string,
  assetId: string,
  fileName: string,
) {
  return `${assetPrefix(userId, projectId, assetId)}source.${fileExtension(fileName)}`;
}

export function assetDerivedKey(userId: string, projectId: string, assetId: string, name: string) {
  if (!DERIVED_NAME.test(name) || name.startsWith("source.")) {
    throw new Error(`Invalid derived file name: ${JSON.stringify(name)}`);
  }
  return `${assetPrefix(userId, projectId, assetId)}${name}`;
}

const DATA_SUFFIX = /^[a-z0-9]{1,32}$/;
const DATA_FILE = /^(0|[1-9][0-9]{0,8})-([a-z0-9]{1,32})\.json$/;

export function projectDataPrefix(userId: string, projectId: string) {
  return `${projectPrefix(userId, projectId)}data/`;
}

export function projectDataKey(
  userId: string,
  projectId: string,
  revision: number,
  suffix: string,
) {
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new Error(`Invalid project revision: ${revision}`);
  }
  if (!DATA_SUFFIX.test(suffix)) {
    throw new Error(`Invalid project data suffix: ${JSON.stringify(suffix)}`);
  }
  return `${projectDataPrefix(userId, projectId)}${revision}-${suffix}.json`;
}

export function projectDataRevision(userId: string, projectId: string, key: string) {
  const prefix = projectDataPrefix(userId, projectId);
  if (!key.startsWith(prefix)) return null;
  const match = DATA_FILE.exec(key.slice(prefix.length));
  return match ? Number(match[1]) : null;
}

const COVER_SUFFIX = /^[a-z0-9]{1,32}$/;
const COVER_FILE = /^[a-z0-9]{1,32}\.(jpg|webp|png)$/;

export function projectCoverPrefix(userId: string, projectId: string) {
  return `${projectPrefix(userId, projectId)}cover/`;
}

export function projectCoverKey(
  userId: string,
  projectId: string,
  suffix: string,
  extension: "jpg" | "webp" | "png",
) {
  if (!COVER_SUFFIX.test(suffix)) {
    throw new Error(`Invalid project cover suffix: ${JSON.stringify(suffix)}`);
  }
  return `${projectCoverPrefix(userId, projectId)}${suffix}.${extension}`;
}

export function isProjectCoverKey(userId: string, projectId: string, key: string) {
  const prefix = projectCoverPrefix(userId, projectId);
  return key.startsWith(prefix) && COVER_FILE.test(key.slice(prefix.length));
}
