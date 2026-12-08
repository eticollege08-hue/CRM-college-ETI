import { describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { FILE_MESSAGES } from "../../src/modules/files/files.constants.js";
import { FilesController } from "../../src/modules/files/files.controller.js";
import { FilesService } from "../../src/modules/files/files.service.js";

import type { Request, Response } from "express";

function createResponseMock() {
    const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
        setHeader: vi.fn().mockReturnThis(),
        type: vi.fn().mockReturnThis(),
        send: vi.fn().mockReturnThis(),
    };
    return res as unknown as Response & {
        status: ReturnType<typeof vi.fn>;
        json: ReturnType<typeof vi.fn>;
        setHeader: ReturnType<typeof vi.fn>;
        type: ReturnType<typeof vi.fn>;
        send: ReturnType<typeof vi.fn>;
    };
}

describe("FilesController", () => {
    it("uploads a file under the authenticated user's company", async () => {
        const service = new FilesService();
        const fileMetadata = {
            id: "file-1",
            companyId: "company-1",
            mimeType: "image/png",
            size: 16,
            originalName: "avatar.png",
            uploadedById: "user-1",
            createdAt: new Date("2026-12-01T00:00:00Z"),
        };
        const uploadSpy = vi.spyOn(service, "upload").mockResolvedValue(fileMetadata);
        const controller = new FilesController(service);

        const req = {
            user: { userId: "user-1", companyId: "company-1", role: "OWNER" },
            file: {
                buffer: Buffer.from("png"),
                mimetype: "image/png",
                originalname: "avatar.png",
                size: 3,
            },
        } as unknown as Request;
        const res = createResponseMock();

        await controller.upload(req, res);

        expect(uploadSpy).toHaveBeenCalledWith(
            { userId: "user-1", companyId: "company-1" },
            req.file,
        );
        expect(res.status).toHaveBeenCalledWith(HttpStatus.CREATED);
        expect(res.json).toHaveBeenCalledWith({
            success: true,
            message: FILE_MESSAGES.UPLOADED,
            file: fileMetadata,
        });
    });

    it("downloads file bytes with safe headers", async () => {
        const service = new FilesService();
        const buffer = Buffer.from("image-bytes");
        const fileMetadata = {
            id: "file-1",
            companyId: "company-1",
            mimeType: "image/webp",
            size: buffer.length,
            originalName: "photo.webp",
            uploadedById: "user-1",
            createdAt: new Date("2026-12-01T00:00:00Z"),
        };
        vi.spyOn(service, "download").mockResolvedValue({ file: fileMetadata, buffer });
        const controller = new FilesController(service);

        const req = {
            params: { id: "file-1" },
            user: { userId: "user-1", companyId: "company-1", role: "OWNER" },
        } as unknown as Request;
        const res = createResponseMock();

        await controller.download(req, res);

        expect(res.status).toHaveBeenCalledWith(HttpStatus.OK);
        expect(res.setHeader).toHaveBeenCalledWith("X-Content-Type-Options", "nosniff");
        expect(res.setHeader).toHaveBeenCalledWith(
            "Content-Disposition",
            'inline; filename="photo.webp"',
        );
        expect(res.type).toHaveBeenCalledWith("image/webp");
        expect(res.send).toHaveBeenCalledWith(buffer);
    });
});
