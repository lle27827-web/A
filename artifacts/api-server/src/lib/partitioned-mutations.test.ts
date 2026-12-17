import assert from "node:assert/strict";
import test from "node:test";
import { partitionMutationEntityKey, partitionEntityKey, type ReservedOperation } from "@workspace/db";
import { reconcileAndReload, upsertMutation } from "./partitioned-mutations";

test("a committed retry reloads the post-commit table snapshot", async () => {
  let stored = "before";
  const operation = { state: "reserved" } as unknown as ReservedOperation;
  const result = await reconcileAndReload(
    operation,
    async () => {
      stored = "after";
      return { state: "committed" } as unknown as ReservedOperation;
    },
    async () => stored,
  );
  assert.equal(result.operation.state, "committed");
  assert.equal(result.rows, "after");
});

test("partitioned facility setting mutations validate tenant-scoped keys", () => {
  const businessId = "11111111-2222-4333-8444-555555555555";
  for (const entityType of ["facility_night_settings", "facility_bonus_settings"]) {
    const mutation = upsertMutation(entityType, 1, { id: 1, businessId, enabled: true });
    assert.equal(
      mutation.entityKey,
      partitionEntityKey(entityType, 1, businessId),
    );
    assert.equal(partitionMutationEntityKey(mutation), mutation.entityKey);
  }
});

test("legacy default-business setting keys remain backward compatible", () => {
  const businessId = "00000000-0000-4000-8000-000000000001";
  const mutation = upsertMutation("facility_night_settings", 1, { id: 1, businessId, enabled: true });
  assert.equal(mutation.entityKey, "facility_night_settings:1");
  assert.equal(partitionMutationEntityKey(mutation), mutation.entityKey);
});
