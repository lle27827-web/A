import assert from "node:assert/strict";
import test from "node:test";
import {
  getBusinessPrintProfileWithClient,
  updateBusinessPrintProfileWithClient,
} from "./business-tenancy";

function mockRegistryClient(rows: Array<Record<string, unknown>>) {
  const calls: Array<{ text: string; values: unknown[] }> = [];
  return {
    calls,
    client: {
      async query(text: string, values: unknown[] = []) {
        calls.push({ text, values });
        return { rows };
      },
    },
  };
}

test("print profile read is restricted to the active business id", async () => {
  const { client, calls } = mockRegistryClient([{
    facility_name: "Cơ sở A",
    facility_address: "Địa chỉ A",
    facility_tax_code: "TAX-A",
    facility_phone: "0900000001",
  }]);

  const profile = await getBusinessPrintProfileWithClient(client, "tenant-a");

  assert.deepEqual(profile, {
    facilityName: "Cơ sở A",
    facilityAddress: "Địa chỉ A",
    facilityTaxCode: "TAX-A",
    facilityPhone: "0900000001",
  });
  assert.match(calls[0]!.text, /WHERE id = \$1::uuid AND active = true/);
  assert.deepEqual(calls[0]!.values, ["tenant-a"]);
  assert.doesNotMatch(calls[0]!.text, /SELECT \*/);
});

test("print profile write requires the selected business and its verified owner", async () => {
  const { client, calls } = mockRegistryClient([{
    facility_name: "Cơ sở B",
    facility_address: "Địa chỉ B",
    facility_tax_code: "TAX-B",
    facility_phone: "0900000002",
  }]);

  const profile = await updateBusinessPrintProfileWithClient(client, {
    businessId: "tenant-b",
    ownerUserId: "owner-b",
    profile: {
      facilityName: "Cơ sở B",
      facilityAddress: "Địa chỉ B",
      facilityTaxCode: "TAX-B",
      facilityPhone: "0900000002",
    },
  });

  assert.equal(profile?.facilityPhone, "0900000002");
  assert.match(calls[0]!.text, /WHERE id = \$1::uuid AND owner_user_id = \$2 AND active = true/);
  assert.deepEqual(calls[0]!.values, [
    "tenant-b",
    "owner-b",
    "Cơ sở B",
    "Địa chỉ B",
    "TAX-B",
    "0900000002",
  ]);
});

test("print profile write fails closed when the owner predicate matches no business", async () => {
  const { client } = mockRegistryClient([]);

  const profile = await updateBusinessPrintProfileWithClient(client, {
    businessId: "tenant-a",
    ownerUserId: "different-owner",
    profile: {
      facilityName: "",
      facilityAddress: "",
      facilityTaxCode: "",
      facilityPhone: "",
    },
  });

  assert.equal(profile, null);
});

test("join code storage uses a keyed, domain-separated HMAC", async () => {
  const { hashJoinCodeForStorage } = await import("./business-tenancy");
  const secret = "a-distinct-32-character-join-secret!";
  const first = hashJoinCodeForStorage("1234567890", secret);
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(first, hashJoinCodeForStorage("1234567890", secret));
  assert.notEqual(first, hashJoinCodeForStorage("1234567891", secret));
  assert.notEqual(first, hashJoinCodeForStorage("1234567890", `${secret}x`));
});

test("platform administrator can enumerate every active business with platform scope", async () => {
  const { client, calls } = mockRegistryClient([
    { id: "business-a", name: "Cơ sở A", owner_user_id: "owner-a" },
    { id: "business-b", name: "Cơ sở B", owner_user_id: "platform-admin" },
  ]);

  const { listBusinessesForIdentityWithClient } = await import("./business-tenancy");
  const businesses = await listBusinessesForIdentityWithClient(client, "platform-admin", true);

  assert.deepEqual(businesses, [
    { id: "business-a", name: "Cơ sở A", role: "platform_admin" },
    { id: "business-b", name: "Cơ sở B", role: "owner" },
  ]);
  assert.match(calls[0]!.text, /WHERE active = true/);
  assert.doesNotMatch(calls[0]!.text, /business_memberships/);
  assert.deepEqual(calls[0]!.values, []);
});

test("ordinary identity only receives businesses with its active membership", async () => {
  const { client, calls } = mockRegistryClient([
    { id: "business-a", name: "Cơ sở A", role: "employee" },
  ]);

  const { listBusinessesForIdentityWithClient } = await import("./business-tenancy");
  const businesses = await listBusinessesForIdentityWithClient(client, "employee-1", false);

  assert.deepEqual(businesses, [
    { id: "business-a", name: "Cơ sở A", role: "employee" },
  ]);
  assert.match(calls[0]!.text, /b\.active = true AND m\.active = true/);
  assert.match(calls[0]!.text, /m\.user_id = \$1/);
  assert.deepEqual(calls[0]!.values, ["employee-1"]);
});

test("member deactivation retry returns the inactive member email without duplicating audit", async () => {
  const calls: Array<{ text: string; values: unknown[] }> = [];
  const client = {
    async query(text: string, values: unknown[] = []) {
      calls.push({ text, values });
      if (calls.length === 1) return { rows: [] };
      if (calls.length === 2) return { rows: [{ email: "employee@example.com" }] };
      throw new Error("Unexpected query");
    },
  };

  const { deactivateBusinessMemberWithClient } = await import("./business-tenancy");
  const member = await deactivateBusinessMemberWithClient(client, {
    businessId: "tenant-a",
    ownerUserId: "owner-a",
    targetUserId: "employee-a",
  });

  assert.deepEqual(member, { email: "employee@example.com" });
  assert.match(calls[0]!.text, /SET active = false/);
  assert.match(calls[1]!.text, /m\.active = false AND m\.role = 'employee'/);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1]!.values, ["tenant-a", "employee-a", "owner-a"]);
});

test("first member deactivation writes one audit event and returns normalized email", async () => {
  const calls: Array<{ text: string; values: unknown[] }> = [];
  const client = {
    async query(text: string, values: unknown[] = []) {
      calls.push({ text, values });
      return calls.length === 1 ? { rows: [{ email: "EMPLOYEE@example.com" }] } : { rows: [] };
    },
  };

  const { deactivateBusinessMemberWithClient } = await import("./business-tenancy");
  const member = await deactivateBusinessMemberWithClient(client, {
    businessId: "tenant-a",
    ownerUserId: "owner-a",
    targetUserId: "employee-a",
  });

  assert.deepEqual(member, { email: "EMPLOYEE@example.com" });
  assert.equal(calls.length, 2);
  assert.match(calls[1]!.text, /business\.member\.deactivate/);
});
