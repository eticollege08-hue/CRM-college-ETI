import { Router } from "express";
import multer, { MulterError } from "multer";

import { HttpStatus } from "#constants/http-status.constants.js";
import { accessFor, ALL_ROLES } from "#middlewares/access.middleware.js";
import { asyncCatch } from "#middlewares/asyncCatch.middleware.js";
import { checkAuthOrigin } from "#middlewares/auth-origin.middleware.js";
import { validateParams } from "#middlewares/validate.middleware.js";
import { uuidSchema } from "#schemas/id.schema.js";
import { ApiError } from "#utils/error.util.js";

import { ALLOWED_MIME_TYPES, FILE_MESSAGES, MAX_FILE_SIZE } from "./files.constants.js";
import { filesController } from "./files.controller.js";

import type { NextFunction, Request, Response } from "express";

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: MAX_FILE_SIZE,
        files: 1,
    },
    fileFilter: (_req, file, cb) => {
        if (ALLOWED_MIME_TYPES.some((allowed) => allowed === file.mimetype)) {
            cb(null, true);
            return;
        }
        cb(new ApiError(HttpStatus.UNSUPPORTED_MEDIA_TYPE, FILE_MESSAGES.INVALID_FILE_TYPE));
    },
});

function handleSingleFileUpload(req: Request, res: Response, next: NextFunction) {
    upload.single("file")(req, res, (err: unknown) => {
        if (!err) {
            next();
            return;
        }
        if (err instanceof MulterError) {
            if (err.code === "LIMIT_FILE_SIZE") {
                next(new ApiError(HttpStatus.PAYLOAD_TOO_LARGE, FILE_MESSAGES.FILE_TOO_LARGE));
                return;
            }
            next(new ApiError(HttpStatus.BAD_REQUEST, err.message));
            return;
        }
        next(err);
    });
}

const router = Router();

router.get("/", accessFor(ALL_ROLES), asyncCatch(filesController.list));
router.post(
    "/",
    accessFor(ALL_ROLES),
    checkAuthOrigin,
    handleSingleFileUpload,
    asyncCatch(filesController.upload),
);
router.get(
    "/:id",
    accessFor(ALL_ROLES),
    validateParams(uuidSchema),
    asyncCatch(filesController.get),
);
router.get(
    "/:id/content",
    accessFor(ALL_ROLES),
    validateParams(uuidSchema),
    asyncCatch(filesController.download),
);
router.delete(
    "/:id",
    accessFor(["OWNER", "HR", "MANAGER"]),
    checkAuthOrigin,
    validateParams(uuidSchema),
    asyncCatch(filesController.remove),
);

export default router;
