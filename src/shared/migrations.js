import {
  acceptMigratedSettings,
  makeMigration,
  submitMigration,
  ApiError,
} from "./api.js";

const pendingKey = "homecc-pending-note-migration";
let pending;
try {
  const saved = JSON.parse(sessionStorage.getItem(pendingKey));
  if (saved?.request?.operationId && Array.isArray(saved.request.updates))
    pending = saved;
} catch {}

export const pendingMigration = () => pending;

function remember(value) {
  pending = value;
  try {
    if (value) sessionStorage.setItem(pendingKey, JSON.stringify(value));
    else sessionStorage.removeItem(pendingKey);
  } catch {
    // The current page can still retry the same request.
  }
}

export function discardRejectedMigration() {
  if (pending?.rejected) remember(undefined);
}

async function send(operation) {
  try {
    const receipt = await submitMigration(operation.request);
    remember(undefined);
    return receipt;
  } catch (error) {
    const rejected =
      error instanceof ApiError && [404, 409, 422].includes(error.status);
    remember({
      ...operation,
      rejected,
      message: rejected ? error.message : undefined,
    });
    if (rejected) throw error;
    throw Error("保存结果待确认。请重试原操作以确认结果。");
  }
}

export async function migrateNotes(cards, nextSettings, draftKey) {
  if (pending) throw Error("还有一项迁移待处理，请先处理该操作。");
  const request = await makeMigration(cards, nextSettings);
  if (!request.updates.length && request.newSettings === undefined) return [];
  const operation = { request, draftKey };
  remember(operation);
  const result = await send(operation);
  acceptMigratedSettings(request, result, nextSettings);
  const versions = new Map(
    result.updates.map(({ id, updated }) => [id, updated]),
  );
  return cards.map((card) => ({
    ...card,
    remoteUpdated: versions.get(card.id),
  }));
}

const ownershipRejections = new Set([
  "请求失败（422）。更新的记录不属于该迁移工作区。",
  "请求失败（409）。来源笔记的归属已变更，请重新打开后再试。",
]);

export function canRetryMigration(operation = pending) {
  return Boolean(
    operation &&
    (!operation.rejected || ownershipRejections.has(operation.message)),
  );
}

export function retryMigration() {
  if (canRetryMigration()) return send(pending);
}
