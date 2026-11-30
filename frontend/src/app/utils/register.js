import { api } from "../pages/api.js";

export function commitPosOperation(kind, register, fields) {
  return api.post("/store/pos/operation", { kind, openedAt: register?.openedAt ?? null, ...fields });
}
