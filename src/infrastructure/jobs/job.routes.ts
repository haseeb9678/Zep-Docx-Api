import express, { Router } from "express";
import { jobMessageSchema, jobPath, type JobMessage, type JobType } from "./job-message.js";

type Verify = (type: JobType, signature: string, body: string) => Promise<boolean>;
type Process = (message: JobMessage) => Promise<void>;

export const createJobRouter = (verify: Verify, process: Process) => {
    const router = Router();
    const raw = express.raw({ type: "application/json", limit: "4kb", inflate: false });

    for (const type of ["EMAIL", "PDF", "RECONCILE"] as const) {
        router.post(jobPath(type), raw, async (req, res) => {
            res.set("Cache-Control", "no-store");
            const signature = req.get("Upstash-Signature");
            if (!signature) {
                res.status(401).json({ error: "Invalid job signature" });
                return;
            }
            if (!Buffer.isBuffer(req.body)) {
                res.status(415).json({ error: "Expected application/json" });
                return;
            }
            const body = req.body.toString("utf8");
            if (!Buffer.from(body, "utf8").equals(req.body) || !await verify(type, signature, body)) {
                res.status(401).json({ error: "Invalid job signature" });
                return;
            }
            let json: unknown;
            try {
                json = JSON.parse(body);
            } catch {
                res.status(400).json({ error: "Invalid job message" });
                return;
            }
            const result = jobMessageSchema.safeParse(json);
            if (!result.success || result.data.type !== type) {
                res.status(400).json({ error: "Invalid job message" });
                return;
            }
            await process(result.data);
            res.sendStatus(204);
        });
    }
    return router;
};

