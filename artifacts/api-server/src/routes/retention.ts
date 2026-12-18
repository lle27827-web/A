import { Router, type IRouter } from "express";
import { cleanupExpiredHistory, deleteExpiredHistoryForBusiness, previewExpiredHistoryForBusiness } from "../lib/retention";
import { currentFacilityBusinessId, requireOwner } from "../lib/owner-auth";
import { retentionCronAuthorizationStatus } from "../lib/retention-auth";
import { purgeOldWriteOperations } from "../lib/massage-idempotency";

const router: IRouter = Router();

router.get("/retention/expired", requireOwner, async (_req, res, next): Promise<void> => {
  try {
    res.set("Cache-Control", "no-store");
    const businessId = currentFacilityBusinessId(res);
    res.json(await previewExpiredHistoryForBusiness(businessId));
  } catch (error) { next(error); }
});

router.delete("/retention/expired", requireOwner, async (req, res, next): Promise<void> => {
  try {
    res.set("Cache-Control", "no-store");
    const businessId = currentFacilityBusinessId(res);
    const result = await deleteExpiredHistoryForBusiness(businessId, req.get("Idempotency-Key"));
    req.log?.info({ businessId, ...result }, "Business five-year history cleanup completed");
    res.json(result);
  } catch (error) { next(error); }
});

router.get("/retention/cleanup", async (req, res, next): Promise<void> => {
  const authStatus = retentionCronAuthorizationStatus(req.get("authorization"), process.env.CRON_SECRET);
  if (authStatus === 503) { res.status(503).json({ error: "Lịch lưu trữ chưa được cấu hình." }); return; }
  if (authStatus === 401) { res.status(401).json({ error: "Không được phép chạy tác vụ lưu trữ." }); return; }
  try {
    res.set("Cache-Control", "no-store");
    const result = await cleanupExpiredHistory();
    req.log?.info(result, "Five-year tenant-scoped retention cleanup completed");
    try {
      const purged = await purgeOldWriteOperations();
      req.log?.info({ purged }, "Old duplicate-write records removed");
    } catch (purgeError) {
      req.log?.warn({ err: purgeError }, "Could not remove old duplicate-write records");
    }
    res.json(result);
  } catch (error) { next(error); }
});

export default router;
