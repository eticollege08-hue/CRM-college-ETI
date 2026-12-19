import { PaymentStatus } from "@prisma/client";
import { z } from "zod";

import { authPageService } from "#modules/auth-ssr/auth-ssr.service.js";
import { uuidSchema } from "#schemas/id.schema.js";
import { getAuthUser } from "#utils/auth-user.util.js";

import { PAGE_DATA, PAGE_PATH, PAYMENT_DEFAULT_STATUS } from "./payroll-ssr.constants.js";
import { payrollPageService } from "./payroll-ssr.service.js";

import type { Request, Response } from "express";

// Stale or hand-edited filters fall back to the defaults instead of an error page.
const paymentsQuerySchema = z.object({
    status: z.enum(PaymentStatus).default(PAYMENT_DEFAULT_STATUS).catch(PAYMENT_DEFAULT_STATUS),
    payrollId: z.uuid().optional().catch(undefined),
    employeeId: z.uuid().optional().catch(undefined),
    page: z.coerce.number().int().positive().max(1000000).default(1).catch(1),
});

async function render(
    req: Request,
    res: Response,
    path: string,
    pageData: object,
    load: (actor: ReturnType<typeof getAuthUser>) => Promise<object>,
) {
    const actor = getAuthUser(req);
    const [profileData, payload] = await Promise.all([
        authPageService.getProfilePageData(actor.userId),
        load(actor),
    ]);
    res.setHeader("Cache-Control", "no-store");
    res.render(path, { ...profileData, ...pageData, ...payload });
}

export const payrollPageController = {
    async payrolls(req: Request, res: Response) {
        await render(req, res, PAGE_PATH.PAYROLL, PAGE_DATA.PAYROLL, (actor) =>
            payrollPageService.payrolls(actor),
        );
    },

    async payrollMonth(req: Request, res: Response) {
        const { id } = uuidSchema.parse(req.params);
        await render(req, res, PAGE_PATH.PAYROLL_MONTH, PAGE_DATA.PAYROLL_MONTH, (actor) =>
            payrollPageService.payrollMonth(actor, id),
        );
    },

    async payments(req: Request, res: Response) {
        const query = paymentsQuerySchema.parse(req.query);
        await render(req, res, PAGE_PATH.PAYMENTS, PAGE_DATA.PAYMENTS, (actor) =>
            payrollPageService.payments(actor, query),
        );
    },
};
