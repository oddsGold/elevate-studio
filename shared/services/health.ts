import { instance } from "./instance";

export async function check() {
  const { data } = await instance.get<{ ok: boolean }>("/health");
  return data;
}
