import { Router } from "express";

import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateBody, validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";

import { roomsController } from "./rooms.controller.js";
import { roomCreateSchema, roomUpdateSchema } from "./rooms.schema.js";

const router = Router();

router.get("/", accessFor(ALL_ROLES), asyncCatch(roomsController.getAll));
router.get("/tags", accessFor(ALL_ROLES), asyncCatch(roomsController.getTags));
router.get(
    "/:id",
    accessFor(ALL_ROLES),
    validateParams(uuidSchema),
    asyncCatch(roomsController.getById),
);
router.post(
    "/",
    checkAuthOrigin,
    accessFor(["OWNER", "MANAGER"]),
    validateBody(roomCreateSchema),
    asyncCatch(roomsController.create),
);
router.patch(
    "/:id",
    checkAuthOrigin,
    accessFor(["OWNER", "MANAGER"]),
    validateParams(uuidSchema),
    validateBody(roomUpdateSchema),
    asyncCatch(roomsController.update),
);
router.delete(
    "/:id",
    checkAuthOrigin,
    accessFor(["OWNER", "MANAGER"]),
    validateParams(uuidSchema),
    asyncCatch(roomsController.delete),
);

export default router;
