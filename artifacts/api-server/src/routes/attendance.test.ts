import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { once } from "node:events";
import attendanceRouter from "./attendance";

test("attendance create, update, and delete return 400 when Idempotency-Key is missing", async () => {
  const app = express();
  app.use(express.json());
  app.use(attendanceRouter);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const today = new Date().toISOString().slice(0, 10);
  try {
    const post = await fetch(`${base}/attendance`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberId: 1, employeeName: "Test", workDate: today, status: "present" }),
    });
    const postBody = (await post.json()) as { error: string };
    assert.equal(post.status, 400, `POST /attendance returned ${post.status}: ${JSON.stringify(postBody)}`);
    assert.match(postBody.error, /Thiếu mã chống ghi trùng/);

    const patch = await fetch(`${base}/attendance/1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "test" }),
    });
    const patchBody = (await patch.json()) as { error: string };
    assert.equal(patch.status, 400, `PATCH /attendance/1 returned ${patch.status}: ${JSON.stringify(patchBody)}`);
    assert.match(patchBody.error, /Thiếu mã chống ghi trùng/);

    const renameOnly = await fetch(`${base}/attendance/1`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "11111111-1111-4111-8111-111111111111",
      },
      body: JSON.stringify({ employeeName: "Tên không khớp nhân viên" }),
    });
    assert.equal(renameOnly.status, 400);
    assert.match(((await renameOnly.json()) as { error: string }).error, /không thể sửa tên nhân viên riêng lẻ/i);

    const deletion = await fetch(`${base}/attendance/1`, { method: "DELETE" });
    assert.equal(deletion.status, 400);
    assert.match(((await deletion.json()) as { error: string }).error, /Thiếu mã chống ghi trùng/);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
