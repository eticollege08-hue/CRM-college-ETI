import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HttpStatus } from "../../src/constants/http-status.constants.js";
import { FILE_MESSAGES, MAX_FILE_SIZE } from "../../src/modules/files/files.constants.js";
import { FilesRepository } from "../../src/modules/files/files.repository.js";
import { FilesService } from "../../src/modules/files/files.service.js";
import { ApiError } from "../../src/utils/error.util.js";

const PNG_HEADER = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

describe("FilesService", () => {
    let storageDir: string;

    beforeEach(async () => {
        storageDir = await fs.mkdtemp(path.join(os.tmpdir(), "crm-files-test-"));
        vi.stubEnv("FILE_STORAGE_DIR", storageDir);
    });

    afterEach(async () => {
        vi.unstubAllEnvs();
        await fs.rm(storageDir, { recursive: true, force: true });
    });

    it("uploads a valid PNG file to disk and persists metadata", async () => {
        const repo = new FilesRepository();
        const createdRecord = {
            id: "file-1",
            companyId: "company-1",
            mimeType: "image/png",
            size: PNG_HEADER.length,
            originalName: "avatar.png",
            uploadedById: "user-1",
            createdAt: new Date("2026-12-01T00:00:00Z"),
        };
        const createSpy = vi.spyOn(repo, "create").mockResolvedValue(createdRecord);

        const service = new FilesService(repo);
        const result = await service.upload(
            { userId: "user-1", companyId: "company-1" },
            {
                buffer: PNG_HEADER,
                mimetype: "image/png",
                originalname: "../avatar.png",
                size: PNG_HEADER.length,
            },
        );

        expect(result).toEqual(createdRecord);
        expect(createSpy).toHaveBeenCalledWith(
            expect.objectContaining({
                companyId: "company-1",
                mimeType: "image/png",
                size: PNG_HEADER.length,
                originalName: "avatar.png",
                uploadedById: "user-1",
            }),
        );

        const persistedPath = path.join(storageDir, createSpy.mock.calls[0][0].storagePath);
        const diskBytes = await fs.readFile(persistedPath);
        expect(diskBytes).toEqual(PNG_HEADER);
    });

    it("cleans up the written file if repository create fails", async () => {
        const repo = new FilesRepository();
        const createSpy = vi.spyOn(repo, "create").mockRejectedValue(new Error("db failure"));

        const service = new FilesService(repo);
        await expect(
            service.upload(
                { userId: "user-1", companyId: "company-1" },
                {
                    buffer: PNG_HEADER,
                    mimetype: "image/png",
                    originalname: "avatar.png",
                    size: PNG_HEADER.length,
                },
            ),
        ).rejects.toThrow("db failure");

        const attemptedPath = path.join(storageDir, createSpy.mock.calls[0][0].storagePath);
        await expect(fs.access(attemptedPath)).rejects.toThrow();
    });

    it("rejects missing, empty, oversized, or spoofed files", async () => {
        const service = new FilesService(new FilesRepository());
        const actor = { userId: "user-1", companyId: "company-1" };

        await expect(service.upload(actor, undefined)).rejects.toMatchObject({
            status: HttpStatus.BAD_REQUEST,
            message: FILE_MESSAGES.FILE_REQUIRED,
        });

        await expect(
            service.upload(actor, {
                buffer: Buffer.alloc(0),
                mimetype: "image/png",
                originalname: "empty.png",
                size: 0,
            }),
        ).rejects.toMatchObject({
            status: HttpStatus.BAD_REQUEST,
            message: FILE_MESSAGES.EMPTY_FILE,
        });

        await expect(
            service.upload(actor, {
                buffer: PNG_HEADER,
                mimetype: "image/png",
                originalname: "big.png",
                size: MAX_FILE_SIZE + 1,
            }),
        ).rejects.toMatchObject({
            status: HttpStatus.PAYLOAD_TOO_LARGE,
            message: FILE_MESSAGES.FILE_TOO_LARGE,
        });

        await expect(
            service.upload(actor, {
                buffer: Buffer.from("not-an-image"),
                mimetype: "image/png",
                originalname: "fake.png",
                size: 12,
            }),
        ).rejects.toMatchObject({
            status: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
            message: FILE_MESSAGES.INVALID_FILE_TYPE,
        });
    });

    it("downloads file content for the owning company and throws 404 otherwise", async () => {
        const repo = new FilesRepository();
        const relativePath = path.join("company-1", "file-1");
        const absolutePath = path.join(storageDir, relativePath);
        await fs.mkdir(path.dirname(absolutePath), { recursive: true });
        await fs.writeFile(absolutePath, PNG_HEADER);

        vi.spyOn(repo, "findWithStoragePath").mockImplementation(async (id, companyId) => {
            if (id === "file-1" && companyId === "company-1") {
                return {
                    id: "file-1",
                    companyId: "company-1",
                    storagePath: relativePath,
                    mimeType: "image/png",
                    size: PNG_HEADER.length,
                    originalName: "avatar.png",
                    uploadedById: "user-1",
                    createdAt: new Date("2026-12-01T00:00:00Z"),
                };
            }
            return null;
        });

        const service = new FilesService(repo);
        const downloaded = await service.download("file-1", "company-1");
        expect(downloaded.buffer).toEqual(PNG_HEADER);
        expect(downloaded.file).not.toHaveProperty("storagePath");

        await expect(service.download("file-1", "company-2")).rejects.toBeInstanceOf(ApiError);
        await expect(service.download("file-1", "company-2")).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
        });
    });

    it("maps Prisma P2025 and P2003 on delete and removes file from disk", async () => {
        const repo = new FilesRepository();
        const relativePath = path.join("company-1", "file-1");
        const absolutePath = path.join(storageDir, relativePath);
        await fs.mkdir(path.dirname(absolutePath), { recursive: true });
        await fs.writeFile(absolutePath, PNG_HEADER);

        const deleteSpy = vi
            .spyOn(repo, "delete")
            .mockResolvedValueOnce({ id: "file-1", storagePath: relativePath });

        const service = new FilesService(repo);
        await service.remove("file-1", "company-1");
        await expect(fs.access(absolutePath)).rejects.toThrow();

        deleteSpy.mockRejectedValueOnce(
            new PrismaClientKnownRequestError("Not found", {
                code: "P2025",
                clientVersion: "5.22.0",
            }),
        );
        await expect(service.remove("missing", "company-1")).rejects.toMatchObject({
            status: HttpStatus.NOT_FOUND,
        });

        deleteSpy.mockRejectedValueOnce(
            new PrismaClientKnownRequestError("In use", {
                code: "P2003",
                clientVersion: "5.22.0",
            }),
        );
        await expect(service.remove("in-use", "company-1")).rejects.toMatchObject({
            status: HttpStatus.CONFLICT,
        });
    });
});
