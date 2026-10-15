import { MediaJob, type Env } from "../src/media-job.ts";

export const SECRET = "s".repeat(32);

export function fakeContainer() {
  let settle: { resolve: () => void; reject: (err: unknown) => void } | undefined;
  let exited: Promise<void> | undefined;
  const container = {
    running: false,
    starts: [] as Record<string, string>[],
    destroyed: [] as unknown[],
    start(options: { env?: Record<string, string> }) {
      if (container.running) throw new Error("Container is already running");
      container.running = true;
      container.starts.push(options.env ?? {});
      exited = new Promise<void>((resolve, reject) => (settle = { resolve, reject }));
    },
    monitor() {
      return exited!;
    },
    async destroy(error?: unknown) {
      container.running = false;
      settle?.reject(error);
    },
    exit(code: number) {
      container.running = false;
      if (code === 0) settle?.resolve();
      else settle?.reject(Object.assign(new Error("exited"), { exitCode: code }));
    },
  };
  return container;
}

export function fakeState(container = fakeContainer()) {
  const store = new Map<string, unknown>();
  const state = {
    store,
    alarm: null as number | null,
    container,
    waitUntil(promise: Promise<unknown>) {
      void promise;
    },
    storage: {
      async get(key: string) {
        return structuredClone(store.get(key));
      },
      async put(key: string, value: unknown) {
        store.set(key, structuredClone(value));
      },
      async delete(key: string) {
        return store.delete(key);
      },
      async setAlarm(time: number) {
        state.alarm = time;
      },
      async deleteAlarm() {
        state.alarm = null;
      },
    },
  };
  return state;
}

export const testEnv = (overrides: Partial<Env> = {}) =>
  ({
    PLATFORM_URL: "http://platform.test",
    CONTAINER_PLATFORM_URL: "http://host.docker.internal:3000",
    PROCESSING_HMAC_SECRET: SECRET,
    ...overrides,
  }) as Env;

export function mediaJob(state = fakeState(), env = testEnv()) {
  return new MediaJob(state as unknown as DurableObjectState, env);
}

export const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
