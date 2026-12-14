import { Router } from "express";
import { accessFor } from "#middlewares/access.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { isAuth } from "#middlewares/auth.middleware.js";
import { validateBody, validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";
import { invoiceController as controller } from "./invoice.controller.js";
import {
    invoiceSchema,
    pricingSchema,
    saveDefaultsSchema,
    sellerSchema,
} from "./invoice.schema.js";

const router = Router();
export const invoicePages = Router();
const allowed = accessFor(["OWNER", "MANAGER"]);
const id = validateParams(uuidSchema);
router.get("/", allowed, asyncCatch(controller.list));
router.get("/seller", allowed, asyncCatch(controller.settings));
router.put(
    "/seller",
    accessFor(["OWNER"]),
    checkAuthOrigin,
    validateBody(sellerSchema),
    asyncCatch(controller.saveSettings),
);
router.get("/defaults", allowed, asyncCatch(controller.defaults));
router.put(
    "/defaults",
    allowed,
    checkAuthOrigin,
    validateBody(saveDefaultsSchema),
    asyncCatch(controller.saveDefaults),
);
router.post("/quote", allowed, checkAuthOrigin, validateBody(pricingSchema), controller.quote);
router.post(
    "/",
    allowed,
    checkAuthOrigin,
    validateBody(invoiceSchema),
    asyncCatch(controller.create),
);
router.get("/:id", allowed, id, asyncCatch(controller.get));
router.put(
    "/:id",
    allowed,
    checkAuthOrigin,
    id,
    validateBody(invoiceSchema),
    asyncCatch(controller.update),
);
for (const action of ["issue", "pay", "cancel"] as const) {
    router.patch(
        "/:id/" + action,
        allowed,
        checkAuthOrigin,
        id,
        asyncCatch(controller.changeStatus(action)),
    );
}
router.get("/:id/pdf", allowed, id, asyncCatch(controller.pdf));
invoicePages.get("/invoices", isAuth, allowed, asyncCatch(controller.listPage));
invoicePages.get("/invoices/create", isAuth, allowed, asyncCatch(controller.formPage));
invoicePages.get("/invoices/:id", isAuth, allowed, id, asyncCatch(controller.formPage));
export default router;
