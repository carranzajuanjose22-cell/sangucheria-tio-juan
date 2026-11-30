export const POS_ACTIVE_MS = 12000;
export const POS_OPEN_IDLE_MS = 15000;
export const POS_CLOSED_MS = 60000;
export const POS_CONFIG_MS = 180000;
export const POS_ACTIVITY_MS = 60000;
export const POS_CONTEXT_MAX_AGE_MS = 78000;

export function posInterval(turn, lastActivity, now = Date.now()) {
  if (!turn) return POS_ACTIVE_MS;
  if (now - lastActivity < POS_ACTIVITY_MS || turn.pos_pending_orders?.length) return POS_ACTIVE_MS;
  return turn.register_state?.isOpen ? POS_OPEN_IDLE_MS : POS_CLOSED_MS;
}
